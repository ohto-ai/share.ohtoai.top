import {
  ChevronRight,
  EyeOff,
  Folder,
  HardDrive,
  LockKeyhole,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { AdminFolder } from '../../../shared/types';

interface Props {
  folders: AdminFolder[];
  selectedId: string;
  onSelect: (id: string) => void;
}

interface TreeNode {
  folder: AdminFolder;
  children: TreeNode[];
}

function buildTree(folders: AdminFolder[]): TreeNode[] {
  const ids = new Set(folders.map((folder) => folder.id));
  const children = new Map<string | null, AdminFolder[]>();

  for (const folder of folders) {
    const parentId =
      folder.parentId && ids.has(folder.parentId) ? folder.parentId : null;
    const list = children.get(parentId) ?? [];
    list.push(folder);
    children.set(parentId, list);
  }

  const build = (parentId: string | null): TreeNode[] =>
    (children.get(parentId) ?? []).map((folder) => ({
      folder,
      children: build(folder.id),
    }));

  return build(null);
}

interface BranchProps {
  node: TreeNode;
  depth: number;
  selectedId: string;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
}

function FolderIndicator({ folder }: { folder: AdminFolder }) {
  if (folder.visibility === 'password') {
    return (
      <span className="tree-state tree-state-lock" title="密码保护">
        <LockKeyhole size={11} aria-hidden />
      </span>
    );
  }
  if (folder.visibility === 'private') {
    return (
      <span className="tree-state tree-state-private" title="私密">
        <EyeOff size={11} aria-hidden />
      </span>
    );
  }
  return null;
}

function Branch({
  node,
  depth,
  selectedId,
  expanded,
  onToggle,
  onSelect,
}: BranchProps) {
  const hasChildren = node.children.length > 0;
  const isOpen = expanded.has(node.folder.id);
  const isSelected = selectedId === node.folder.id;

  return (
    <div className="tree-branch">
      <div
        className={`tree-row${isSelected ? ' is-selected' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
      >
        {hasChildren ? (
          <button
            type="button"
            className={`tree-toggle${isOpen ? ' is-open' : ''}`}
            onClick={() => onToggle(node.folder.id)}
            aria-label={isOpen ? '折叠' : '展开'}
            tabIndex={-1}
          >
            <ChevronRight size={13} />
          </button>
        ) : (
          <span className="tree-toggle-placeholder" />
        )}
        <button
          type="button"
          className="tree-label"
          onClick={() => onSelect(node.folder.id)}
          title={node.folder.name}
        >
          <Folder size={15} className="tree-folder-icon" aria-hidden />
          <span className="tree-name">{node.folder.name}</span>
          <FolderIndicator folder={node.folder} />
        </button>
      </div>
      {hasChildren && isOpen ? (
        <div className="tree-children">
          {node.children.map((child) => (
            <Branch
              key={child.folder.id}
              node={child}
              depth={depth + 1}
              selectedId={selectedId}
              expanded={expanded}
              onToggle={onToggle}
              onSelect={onSelect}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function AdminFolderTree({
  folders,
  selectedId,
  onSelect,
}: Props) {
  const tree = useMemo(() => buildTree(folders), [folders]);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(['root']),
  );

  useEffect(() => {
    const map = new Map(folders.map((folder) => [folder.id, folder]));
    const toExpand = new Set<string>(['root']);
    let current = map.get(selectedId);
    let guard = 0;

    while (current && guard < 100) {
      if (current.parentId) {
        toExpand.add(current.parentId);
        current = map.get(current.parentId);
      } else {
        break;
      }
      guard += 1;
    }

    setExpanded((previous) => {
      const next = new Set(previous);
      for (const id of toExpand) next.add(id);
      return next;
    });
  }, [folders, selectedId]);

  const toggle = (id: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const rootSelected = selectedId === 'root';

  return (
    <nav className="admin-tree" aria-label="文件夹树">
      <div className={`tree-row tree-root${rootSelected ? ' is-selected' : ''}`}>
        <span className="tree-toggle-placeholder" />
        <button
          type="button"
          className="tree-label"
          onClick={() => onSelect('root')}
        >
          <HardDrive size={15} className="tree-folder-icon" aria-hidden />
          <span className="tree-name">全部文件</span>
        </button>
      </div>
      {tree.map((node) => (
        <Branch
          key={node.folder.id}
          node={node}
          depth={1}
          selectedId={selectedId}
          expanded={expanded}
          onToggle={toggle}
          onSelect={onSelect}
        />
      ))}
    </nav>
  );
}