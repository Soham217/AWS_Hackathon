import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { FeatureRoute } from './lib/featureRoute';

// Each feature folder exports its routes from src/features/<feature>/route.tsx; they are picked up here automatically.
const modules = import.meta.glob<{ routes: FeatureRoute[] }>('./features/*/route.tsx', { eager: true });
const featureRoutes = Object.values(modules).flatMap((m) => m.routes);

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {featureRoutes.map((r) => (
          <Route key={r.path} path={r.path} element={r.element} />
        ))}
        <Route path="*" element={<Navigate to="/report" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
