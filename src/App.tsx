import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from './layouts/AppLayout';
import { AppErrorScreen, ErrorBoundary } from './components/common/ErrorBoundary';
import { HomePage } from './components/home/HomePage';
import { InventoryPage } from './components/inventory/InventoryPage';
import { ProductList } from './components/inventory/ProductList';
import { VendorCategoryList } from './components/inventory/VendorCategoryList';
import { ProductDetail } from './components/product/ProductDetail';
import { RetrofitStudio } from './components/retrofit/RetrofitStudio';
import { ProjectStudioPage } from './components/project-studio/ProjectStudioPage';
import { ProjectDetailPage } from './components/project-studio/ProjectDetailPage';
import { CompanyProfilePage } from './components/settings/CompanyProfilePage';
import { AnalyticsPage } from './components/analytics/AnalyticsPage';
import { LoginPage } from './components/auth/LoginPage';
import { RegisterPage } from './components/auth/RegisterPage';
import { ProtectedRoute } from './components/auth/ProtectedRoute';

function App() {
  return (
    <ErrorBoundary fallback={<AppErrorScreen />}>
      <BrowserRouter>
        <Routes>
          {/* Public auth routes */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          {/* Protected app routes */}
          <Route element={<ProtectedRoute />}>
            <Route element={<AppLayout />}>
              <Route path="/" element={<HomePage />} />
              <Route path="/inventory" element={<InventoryPage />} />
              <Route path="/inventory/vendor/:vendorId" element={<VendorCategoryList />} />
              <Route path="/inventory/vendor/:vendorId/products" element={<ProductList />} />
              <Route
                path="/inventory/vendor/:vendorId/category/:categoryId"
                element={<ProductList />}
              />
              <Route path="/inventory/category/:categoryId" element={<ProductList />} />
              <Route path="/inventory/product/:productId" element={<ProductDetail />} />
              <Route path="/retrofit" element={<RetrofitStudio />} />
              <Route path="/retrofit/:sessionId" element={<RetrofitStudio />} />
              {/* Chat now lives on the Home page as an embedded workspace */}
              <Route path="/chat" element={<Navigate to="/" replace />} />
              <Route path="/chat/:sessionId" element={<Navigate to="/" replace />} />
              <Route path="/project-studio" element={<ProjectStudioPage />} />
              <Route path="/project-studio/:projectId" element={<ProjectDetailPage />} />
              <Route path="/settings" element={<Navigate to="/settings/company-profile" replace />} />
              <Route path="/settings/company-profile" element={<CompanyProfilePage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
            </Route>
          </Route>
        </Routes>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
