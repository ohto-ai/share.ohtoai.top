import { Route, Routes } from 'react-router-dom';
import PublicLayout from './components/PublicLayout';
import AdminPage from './pages/AdminPage';
import FilePage from './pages/FilePage';
import FolderPage from './pages/FolderPage';
import NotFoundPage from './pages/NotFoundPage';
import UploadPage from './pages/UploadPage';

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<FolderPage />} />
        <Route path="f/:folderId" element={<FolderPage />} />
        <Route path="v/:fileId" element={<FilePage />} />
        <Route path="upload" element={<UploadPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="admin" element={<AdminPage />} />
    </Routes>
  );
}