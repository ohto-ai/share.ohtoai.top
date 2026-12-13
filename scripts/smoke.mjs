import assert from 'node:assert/strict';

const BASE = process.env.SMOKE_BASE_URL ?? 'http://127.0.0.1:8797';
const stamp = Date.now().toString(36);
const created = [];

async function parseResponse(response) {
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { response, data, text };
}

async function request(path, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...options.headers,
  };
  let body = options.body;

  if (
    body !== undefined &&
    body !== null &&
    !(body instanceof Blob) &&
    !(body instanceof Uint8Array) &&
    !(body instanceof ArrayBuffer) &&
    typeof body !== 'string'
  ) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }

  if (options.cookie) headers.Cookie = options.cookie;

  const response = await fetch(`${BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body,
  });
  const parsed = await parseResponse(response);

  if (!response.ok) {
    throw new Error(
      `${options.method ?? 'GET'} ${path} -> ${response.status}: ${parsed.text.slice(0, 500)}`,
    );
  }
  return parsed;
}

async function admin(path, options = {}) {
  return request(path, options);
}

function cookieHeader(response) {
  const values =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  return values.map((value) => value.split(';', 1)[0]).join('; ');
}

function log(step) {
  console.log(`  ✓ ${step}`);
}

async function uploadBytes(parentId, name, bytes, contentType) {
  const init = await admin('/api/admin/uploads', {
    method: 'POST',
    body: { parentId, name, size: bytes.length, contentType },
  });
  if (init.data.mode !== 'single') {
    throw new Error(`Expected single upload for ${name}`);
  }
  const uploaded = await request('/api/admin/uploads/single', {
    method: 'PUT',
    headers: { 'x-upload-token': init.data.token },
    body: bytes,
  });
  return uploaded.data.file;
}

function moveNode(nodeId, parentId) {
  return admin(`/api/admin/nodes/${nodeId}/move`, {
    method: 'POST',
    body: { parentId },
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getAdminFile(folderId, fileId) {
  const listing = await admin(`/api/admin/folders/${folderId}`);
  const file = listing.data.children.find(
    (child) => child.kind === 'file' && child.id === fileId,
  );
  if (!file) throw new Error(`file ${fileId} not found in folder ${folderId}`);
  return file;
}

async function waitForDownloadCount(folderId, fileId, expected) {
  let last = -1;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const file = await getAdminFile(folderId, fileId);
    last = file.downloadCount;
    if (last === expected) return file;
    await sleep(100);
  }
  throw new Error(
    `download count for ${fileId}: expected ${expected}, got ${last}`,
  );
}

async function cleanup() {
  for (const folder of created) {
    try {
      await admin(`/api/admin/nodes/${folder.id}`, { method: 'DELETE' });
    } catch {
      // 忽略清理失败，避免掩盖真正的测试错误。
    }
  }
}

try {
  console.log(`Smoke test against ${BASE}`);

  const health = await request('/api/health');
  assert.equal(health.data.ok, true);
  log('health');

  const site = await request('/api/site');
  assert.ok(site.data.siteName);
  log('site settings');

  const session = await admin('/api/admin/session');
  assert.equal(session.data.dev, true);
  log('local development admin session');

  // 可选：Worker 的 .dev.vars 中设置相同的 ADMIN_PASSWORD 后，
  // 用 SMOKE_ADMIN_PASSWORD 环境变量开启密码登录测试。
  if (process.env.SMOKE_ADMIN_PASSWORD) {
    const login = await request('/api/admin/login', {
      method: 'POST',
      body: { password: process.env.SMOKE_ADMIN_PASSWORD },
    });
    assert.equal(login.data.dev, false);
    assert.equal(login.data.email, '密码登录');

    const passwordSession = await request('/api/admin/session', {
      cookie: cookieHeader(login.response),
    });
    assert.equal(passwordSession.data.dev, false);
    assert.equal(passwordSession.data.email, '密码登录');

    const logout = await request('/api/admin/logout', {
      method: 'POST',
      cookie: cookieHeader(login.response),
    });
    assert.equal(logout.data.ok, true);
    log('password admin login / logout');
  }

  const publicFolder = await admin('/api/admin/folders', {
    method: 'POST',
    body: {
      parentId: 'root',
      name: `smoke-public-${stamp}`,
      description: '冒烟测试公开目录',
      visibility: 'public',
    },
  });
  created.push(publicFolder.data.folder);

  const lockedFolder = await admin('/api/admin/folders', {
    method: 'POST',
    body: {
      parentId: 'root',
      name: `smoke-locked-${stamp}`,
      description: '冒烟测试密码目录',
      visibility: 'password',
      password: 'smoke-1234',
    },
  });
  created.push(lockedFolder.data.folder);

  const privateFolder = await admin('/api/admin/folders', {
    method: 'POST',
    body: {
      parentId: 'root',
      name: `smoke-private-${stamp}`,
      visibility: 'private',
    },
  });
  created.push(privateFolder.data.folder);

  const moveDest = await admin('/api/admin/folders', {
    method: 'POST',
    body: {
      parentId: 'root',
      name: `smoke-move-${stamp}`,
      description: '移动测试目标目录',
      visibility: 'public',
    },
  });
  created.push(moveDest.data.folder);
  log('create public / password / private / move folders');

  const rootBrowse = await request('/api/folders/root');
  const rootIds = rootBrowse.data.children.map((child) => child.id);
  assert.ok(rootIds.includes(publicFolder.data.folder.id));
  assert.ok(rootIds.includes(lockedFolder.data.folder.id));
  assert.ok(!rootIds.includes(privateFolder.data.folder.id));

  const lockedCard = rootBrowse.data.children.find(
    (child) => child.id === lockedFolder.data.folder.id,
  );
  assert.equal(lockedCard.locked, true);
  log('public listing hides private folder and marks password folder locked');

  const lockedAncestor = await request(
    `/api/folders/${privateFolder.data.folder.id}`,
  ).catch((error) => error);
  assert.ok(lockedAncestor instanceof Error);
  assert.match(lockedAncestor.message, /404/);
  log('private folder direct access returns 404');

  const smallText = 'hello share site\n'.repeat(120);
  const smallBytes = new TextEncoder().encode(smallText);
  const smallFile = await uploadBytes(
    publicFolder.data.folder.id,
    `hello-${stamp}.txt`,
    smallBytes,
    'text/plain',
  );
  log('single upload');

  const initialCard = await getAdminFile(
    publicFolder.data.folder.id,
    smallFile.id,
  );
  assert.equal(initialCard.downloadCount, 0);

  const previewResponse = await fetch(
    `${BASE}/api/files/${smallFile.id}/content`,
  );
  assert.equal(previewResponse.status, 200);
  await previewResponse.text();

  const headDownload = await fetch(
    `${BASE}/api/files/${smallFile.id}/content?download=1`,
    { method: 'HEAD' },
  );
  assert.equal(headDownload.status, 200);

  const rangeDownload = await fetch(
    `${BASE}/api/files/${smallFile.id}/content?download=1`,
    { headers: { Range: 'bytes=0-4' } },
  );
  assert.equal(rangeDownload.status, 206);
  await rangeDownload.text();

  const adminDownload = await fetch(
    `${BASE}/api/files/${smallFile.id}/content?download=1&admin=1`,
  );
  assert.equal(adminDownload.status, 200);
  await adminDownload.text();

  await sleep(400);
  assert.equal(
    (
      await getAdminFile(publicFolder.data.folder.id, smallFile.id)
    ).downloadCount,
    0,
  );

  const countedDownload = await fetch(
    `${BASE}/api/files/${smallFile.id}/content?download=1`,
  );
  assert.equal(await countedDownload.text(), smallText);
  await waitForDownloadCount(
    publicFolder.data.folder.id,
    smallFile.id,
    1,
  );

  const publicListing = await request(
    `/api/folders/${publicFolder.data.folder.id}`,
  );
  const listedFile = publicListing.data.children.find(
    (child) => child.kind === 'file' && child.id === smallFile.id,
  );
  assert.equal(listedFile.downloadCount, 1);

  const publicFileDetail = await request(`/api/files/${smallFile.id}`);
  assert.equal(publicFileDetail.data.downloadCount, 1);
  log('download count ignores preview/HEAD/range/admin and is exposed publicly');

  const countFolder = await admin('/api/admin/folders', {
    method: 'POST',
    body: {
      parentId: publicFolder.data.folder.id,
      name: `count-check-${stamp}`,
      visibility: 'public',
    },
  });
  await admin('/api/admin/folders', {
    method: 'POST',
    body: {
      parentId: countFolder.data.folder.id,
      name: `hidden-child-${stamp}`,
      visibility: 'private',
    },
  });
  const countListing = await request(
    `/api/folders/${publicFolder.data.folder.id}`,
  );
  const countCard = countListing.data.children.find(
    (child) => child.id === countFolder.data.folder.id,
  );
  assert.equal(countCard.childCount, 0);
  log('public child count excludes private subfolders');

  const moveText = 'file move smoke content';
  const moveFile = await uploadBytes(
    publicFolder.data.folder.id,
    `move-file-${stamp}.txt`,
    new TextEncoder().encode(moveText),
    'text/plain',
  );

  const fileMove = await moveNode(
    moveFile.id,
    moveDest.data.folder.id,
  );
  assert.equal(fileMove.data.moved, true);
  assert.equal(fileMove.data.node.parentId, moveDest.data.folder.id);

  const destListing = await request(
    `/api/folders/${moveDest.data.folder.id}`,
  );
  assert.ok(
    destListing.data.children.some((child) => child.id === moveFile.id),
  );

  const movedContent = await fetch(
    `${BASE}/api/files/${moveFile.id}/content?download=1`,
  );
  assert.equal(await movedContent.text(), moveText);
  log('file move preserves content and stable file URL');

  await moveNode(moveFile.id, 'root');
  const rootAfterMove = await request('/api/folders/root');
  assert.ok(
    rootAfterMove.data.children.some((child) => child.id === moveFile.id),
  );
  await moveNode(moveFile.id, moveDest.data.folder.id);

  const dupeName = `dupe-${stamp}.txt`;
  await uploadBytes(
    moveDest.data.folder.id,
    dupeName,
    new TextEncoder().encode('destination duplicate'),
    'text/plain',
  );
  const dupeSource = await uploadBytes(
    publicFolder.data.folder.id,
    dupeName,
    new TextEncoder().encode('source duplicate'),
    'text/plain',
  );
  const dupeMove = await moveNode(
    dupeSource.id,
    moveDest.data.folder.id,
  );
  assert.equal(dupeMove.data.node.name, `dupe-${stamp} (1).txt`);
  log('file move auto-renames destination name conflicts');

  const selfMove = await fetch(
    `${BASE}/api/admin/nodes/${publicFolder.data.folder.id}/move`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentId: publicFolder.data.folder.id }),
    },
  );
  assert.equal(selfMove.status, 400);

  const descendantMove = await fetch(
    `${BASE}/api/admin/nodes/${publicFolder.data.folder.id}/move`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentId: countFolder.data.folder.id }),
    },
  );
  assert.equal(descendantMove.status, 400);
  log('folder self/descendant moves rejected');

  const folderMove = await moveNode(
    countFolder.data.folder.id,
    moveDest.data.folder.id,
  );
  assert.equal(folderMove.data.moved, true);
  assert.equal(folderMove.data.node.parentId, moveDest.data.folder.id);
  const movedFolderListing = await request(
    `/api/folders/${moveDest.data.folder.id}`,
  );
  assert.ok(
    movedFolderListing.data.children.some(
      (child) => child.id === countFolder.data.folder.id,
    ),
  );
  log('folder move updates parent and listing');

  const lockedText = 'locked file content';
  const lockedFile = await uploadBytes(
    lockedFolder.data.folder.id,
    `locked-note-${stamp}.txt`,
    new TextEncoder().encode(lockedText),
    'text/plain',
  );
  const privateFile = await uploadBytes(
    privateFolder.data.folder.id,
    `private-${stamp}.txt`,
    new TextEncoder().encode('private file'),
    'text/plain',
  );

  const lockedFilePage = await request(`/api/files/${lockedFile.id}`);
  assert.equal(lockedFilePage.data.locked, true);
  const lockedContent = await fetch(
    `${BASE}/api/files/${lockedFile.id}/content`,
  );
  assert.equal(lockedContent.status, 403);

  const privateFilePage = await request(`/api/files/${privateFile.id}`).catch(
    (error) => error,
  );
  assert.ok(privateFilePage instanceof Error);
  assert.match(privateFilePage.message, /404/);
  log('file access inherits folder password/private rules');

  const largeSize = 17 * 1024 * 1024 + 123;
  const large = Buffer.alloc(largeSize, 0x61);
  large.write('LARGE-FILE-SMOKE', 0, 'utf8');

  const largeInit = await admin('/api/admin/uploads', {
    method: 'POST',
    body: {
      parentId: publicFolder.data.folder.id,
      name: `large-${stamp}.bin`,
      size: large.length,
      contentType: 'application/octet-stream',
    },
  });
  assert.equal(largeInit.data.mode, 'multipart');
  assert.ok(largeInit.data.partCount > 1);

  const parts = [];
  for (let partNumber = 1; partNumber <= largeInit.data.partCount; partNumber += 1) {
    const start = (partNumber - 1) * largeInit.data.partSize;
    const end = Math.min(large.length, start + largeInit.data.partSize);
    const part = await request('/api/admin/uploads/part', {
      method: 'PUT',
      headers: {
        'x-upload-token': largeInit.data.token,
        'x-part-number': String(partNumber),
      },
      body: large.subarray(start, end),
    });
    parts.push(part.data);
  }

  const largeUpload = await admin('/api/admin/uploads/complete', {
    method: 'POST',
    headers: { 'x-upload-token': largeInit.data.token },
    body: { parts },
  });
  const largeFile = largeUpload.data.file;
  assert.equal(largeFile.size, large.length);
  log(`multipart upload (${largeInit.data.partCount} parts, ${largeFile.size} bytes)`);

  const folderBrowse = await request(
    `/api/folders/${publicFolder.data.folder.id}`,
  );
  const fileNames = folderBrowse.data.children
    .filter((child) => child.kind === 'file')
    .map((child) => child.name);
  assert.ok(fileNames.includes(smallFile.name));
  assert.ok(fileNames.includes(largeFile.name));
  log('folder listing includes uploaded files');

  const download = await fetch(
    `${BASE}/api/files/${smallFile.id}/content?download=1`,
  );
  assert.equal(download.status, 200);
  assert.equal(await download.text(), smallText);
  await waitForDownloadCount(
    publicFolder.data.folder.id,
    smallFile.id,
    2,
  );
  log('download full content and increments count');

  const range = await fetch(`${BASE}/api/files/${largeFile.id}/content`, {
    headers: { Range: 'bytes=0-9' },
  });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), 'LARGE-FILE');
  const contentRange = range.headers.get('content-range');
  assert.ok(contentRange?.endsWith(`/${large.length}`));
  log('HTTP Range request (206)');

  const head = await fetch(`${BASE}/api/files/${largeFile.id}/content`, {
    method: 'HEAD',
  });
  assert.equal(head.status, 200);
  assert.equal(Number(head.headers.get('content-length')), large.length);
  log('HEAD content length');

  const lockedPage = await request(
    `/api/folders/${lockedFolder.data.folder.id}`,
  );
  assert.equal(lockedPage.data.locked, true);

  const wrongUnlock = await fetch(
    `${BASE}/api/folders/${lockedFolder.data.folder.id}/unlock`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    },
  );
  assert.equal(wrongUnlock.status, 401);
  log('wrong folder password rejected');

  const unlock = await fetch(
    `${BASE}/api/folders/${lockedFolder.data.folder.id}/unlock`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'smoke-1234' }),
    },
  );
  assert.equal(unlock.status, 200);
  const grantCookie = cookieHeader(unlock);
  assert.match(grantCookie, /share_grants=/);

  const unlockedPage = await request(
    `/api/folders/${lockedFolder.data.folder.id}`,
    { cookie: grantCookie },
  );
  assert.equal(unlockedPage.data.locked, false);
  const stillLocked = await request(
    `/api/folders/${lockedFolder.data.folder.id}`,
  );
  assert.equal(stillLocked.data.locked, true);

  const unlockedFilePage = await request(`/api/files/${lockedFile.id}`, {
    cookie: grantCookie,
  });
  assert.equal(unlockedFilePage.data.locked, false);
  const unlockedContent = await fetch(
    `${BASE}/api/files/${lockedFile.id}/content`,
    { headers: { Cookie: grantCookie } },
  );
  assert.equal(unlockedContent.status, 200);
  assert.equal(await unlockedContent.text(), lockedText);
  log('correct password grants folder and file access via signed cookie');

  await admin(`/api/admin/folders/${publicFolder.data.folder.id}`, {
    method: 'PATCH',
    body: { visibility: 'private' },
  });
  const hiddenRoot = await request('/api/folders/root');
  assert.ok(
    !hiddenRoot.data.children.some(
      (child) => child.id === publicFolder.data.folder.id,
    ),
  );
  await admin(`/api/admin/folders/${publicFolder.data.folder.id}`, {
    method: 'PATCH',
    body: { visibility: 'public' },
  });
  log('folder visibility can be switched to private and back');

  await admin(`/api/admin/files/${smallFile.id}`, {
    method: 'PATCH',
    body: {
      name: `renamed-${stamp}.txt`,
      description: '重命名后的说明',
    },
  });
  const renamedBrowse = await request(
    `/api/folders/${publicFolder.data.folder.id}`,
  );
  assert.ok(
    renamedBrowse.data.children.some(
      (child) => child.id === smallFile.id && child.name.startsWith('renamed-'),
    ),
  );
  log('file metadata rename');

  const tree = await admin('/api/admin/tree');
  assert.ok(tree.data.folders.some((folder) => folder.id === publicFolder.data.folder.id));
  assert.ok(tree.data.stats.downloadCount >= 2);
  log('admin tree includes total download count');

  const crossSite = await fetch(`${BASE}/api/admin/folders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://evil.example',
    },
    body: JSON.stringify({
      parentId: 'root',
      name: `should-not-exist-${stamp}`,
    }),
  });
  assert.equal(crossSite.status, 403);
  log('cross-site mutations rejected');

  await cleanup();
  created.length = 0;

  const finalRoot = await request('/api/folders/root');
  assert.ok(
    !finalRoot.data.children.some((child) =>
      [
        publicFolder.data.folder.id,
        lockedFolder.data.folder.id,
        privateFolder.data.folder.id,
        moveDest.data.folder.id,
      ].includes(child.id),
    ),
  );
  log('cleanup');

  console.log('\nAll smoke tests passed.');
} catch (error) {
  await cleanup();
  console.error('\nSmoke test failed:');
  console.error(error);
  process.exitCode = 1;
}