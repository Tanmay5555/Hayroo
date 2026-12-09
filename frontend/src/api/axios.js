import axios from 'axios';
import toast from 'react-hot-toast';

const API_BASE_URL = import.meta.env.VITE_API_URL || '/api/v1';

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

export const getStoredToken = () =>
  localStorage.getItem('apexbazaar_token') || localStorage.getItem('hayroo_token');

let cachedCsrfToken = null;

const getCsrfTokenValue = () => {
  if (cachedCsrfToken) return cachedCsrfToken;
  if (typeof document !== 'undefined') {
    const match = document.cookie.match(/(?:^|;\s*)csrfToken=([^;]+)/);
    if (match) return decodeURIComponent(match[1]);
  }
  return localStorage.getItem('hayroo_csrf_token') || '';
};

const persistCsrfToken = (headers) => {
  const token = headers?.['x-csrf-token'];
  if (token) {
    cachedCsrfToken = token;
    localStorage.setItem('hayroo_csrf_token', token);
  }
};

export const clearStoredSession = () => {
  cachedCsrfToken = null;
  localStorage.removeItem('apexbazaar_token');
  localStorage.removeItem('hayroo_token');
  localStorage.removeItem('hayroo_has_session');
  localStorage.removeItem('hayroo_csrf_token');
};

const hasActiveSessionHint = () =>
  Boolean(getStoredToken()) || localStorage.getItem('hayroo_has_session') === '1';

// Shared promise mutex so concurrent 401 requests share a single /auth/refresh request
let refreshInFlightPromise = null;

const refreshAccessTokenWithMutex = () => {
  if (!refreshInFlightPromise) {
    const csrfToken = getCsrfTokenValue();
    refreshInFlightPromise = axios
      .post(
        `${API_BASE_URL}/auth/refresh`,
        {},
        {
          withCredentials: true,
          timeout: 10000,
          headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : {},
        }
      )
      .then((res) => {
        persistCsrfToken(res.headers);
        const newToken = res.data?.data?.accessToken || res.data?.data?.token;
        if (newToken) {
          localStorage.setItem('apexbazaar_token', newToken);
          localStorage.setItem('hayroo_has_session', '1');
        }
        return newToken || null;
      })
      .finally(() => {
        refreshInFlightPromise = null;
      });
  }
  return refreshInFlightPromise;
};

// Request Interceptor: Attach bearer token and guest session ID
apiClient.interceptors.request.use(
  (config) => {
    const token = getStoredToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    let guestSessionId = localStorage.getItem('hayroo_guest_session_id');
    if (!guestSessionId) {
      guestSessionId = `guest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem('hayroo_guest_session_id', guestSessionId);
    }
    config.headers['X-Guest-Session-Id'] = guestSessionId;
    const method = (config.method || 'GET').toUpperCase();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const csrfToken = getCsrfTokenValue();
      if (csrfToken) {
        config.headers['X-CSRF-Token'] = csrfToken;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor: Shared-mutex token refresh & deduplicated error reporting
apiClient.interceptors.response.use(
  (response) => {
    persistCsrfToken(response.headers);
    return response;
  },
  async (error) => {
    const originalRequest = error.config || {};

    // Only attempt refresh on 401 when the user actually has an active session (never for guests)
    if (
      error.response?.status === 401 &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/login') &&
      !originalRequest.url?.includes('/auth/refresh') &&
      hasActiveSessionHint()
    ) {
      originalRequest._retry = true;
      try {
        const newToken = await refreshAccessTokenWithMutex();
        if (newToken) {
          originalRequest.headers = originalRequest.headers || {};
          originalRequest.headers.Authorization = `Bearer ${newToken}`;
          return apiClient(originalRequest);
        }
      } catch (refreshErr) {
        const refreshStatus = refreshErr?.response?.status;
        if (refreshStatus === 401 || refreshStatus === 403) {
          clearStoredSession();
        }
      }
    }

    const message = error.response?.data?.message || error.message || 'An unexpected error occurred';
    const isSilentEndpoint =
      originalRequest.url?.includes('/auth/me') ||
      originalRequest.silentError === true;

    if (!isSilentEndpoint) {
      toast.error(message);
    }

    return Promise.reject(error);
  }
);

export default apiClient;
