import { create } from 'zustand';
import apiClient, { clearStoredSession, getStoredToken } from '../api/axios';
import { logoutFirebase } from '../utils/firebase';
import { useCartStore } from './useCartStore';
import { useWishlistStore } from './useWishlistStore';
import toast from 'react-hot-toast';

const syncCommerceStores = () => {
  try {
    useCartStore.getState().fetchCart();
    useWishlistStore.getState().fetchWishlist();
  } catch {
    // ignore background sync failures
  }
};

const normalizeUser = (u) => {
  if (!u) return null;
  const fullName = u.fullName || u.name || 'Shopper';
  const phoneNumber = u.phoneNumber || u.phone || '';
  return {
    ...u,
    fullName,
    name: fullName,
    phoneNumber,
    phone: phoneNumber,
  };
};

const persistSessionToken = (token) => {
  if (token) {
    localStorage.setItem('apexbazaar_token', token);
  }
  localStorage.setItem('hayroo_has_session', '1');
};

export const useAuthStore = create((set) => ({
  user: null,
  token: getStoredToken() || null,
  isLoading: true,
  isAuthModalOpen: false,
  authModalTab: 'otp', // 'otp' | 'login' | 'register'

  setAuthModal: (isOpen, tab = 'otp') => set({ isAuthModalOpen: isOpen, authModalTab: tab }),

  fetchUser: async () => {
    const existingToken = getStoredToken();
    const hasSession = existingToken || localStorage.getItem('hayroo_has_session') === '1';

    // Skip /auth/me & /auth/refresh completely for unauthenticated guests
    if (!hasSession) {
      set({ user: null, token: null, isLoading: false });
      return;
    }

    set({ isLoading: true });
    try {
      const res = await apiClient.get('/auth/me', { silentError: true });
      const rawUser = res.data.data.user || res.data.data;
      set({ user: normalizeUser(rawUser), token: getStoredToken() || existingToken, isLoading: false });
    } catch (err) {
      const status = err?.response?.status;
      if (status === 401 || status === 403) {
        clearStoredSession();
        set({ user: null, token: null, isLoading: false });
      } else {
        // Do not wipe valid sessions on transient network/5xx cold starts
        set({ isLoading: false });
      }
    }
  },

  requestPhoneOtp: async (phoneNumber) => {
    try {
      const res = await apiClient.post(
        '/auth/phone/otp-request',
        { phoneNumber },
        { silentError: true }
      );
      toast.success(res.data.data.message || 'Verification code sent via SMS.');
      return res.data.data;
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to request OTP');
      return null;
    }
  },

  verifyPhoneOtp: async (phoneNumber, otp) => {
    set({ isLoading: true });
    try {
      const res = await apiClient.post(
        '/auth/phone/otp-verify',
        { phoneNumber, otp },
        { silentError: true }
      );
      const { user, accessToken, token } = res.data.data;
      const finalToken = accessToken || token;
      persistSessionToken(finalToken);
      set({ user: normalizeUser(user), token: finalToken, isLoading: false, isAuthModalOpen: false });
      syncCommerceStores();
      toast.success(`Welcome to Hayroo, ${user.fullName || 'Shopper'}.`);
      return true;
    } catch (err) {
      set({ isLoading: false });
      toast.error(err.response?.data?.message || 'Invalid or expired OTP');
      return false;
    }
  },

  login: async (email, password) => {
    set({ isLoading: true });
    try {
      const res = await apiClient.post('/auth/login', { email, password }, { silentError: true });
      const { user, accessToken, token } = res.data.data;
      const finalToken = accessToken || token;
      persistSessionToken(finalToken);
      set({ user: normalizeUser(user), token: finalToken, isLoading: false, isAuthModalOpen: false });
      syncCommerceStores();
      toast.success(`Welcome back, ${user.fullName || user.name || 'Shopper'}.`);
      return true;
    } catch (err) {
      set({ isLoading: false });
      toast.error(err.response?.data?.message || 'Invalid email or password');
      return false;
    }
  },

  register: async (name, email, password, phone) => {
    set({ isLoading: true });
    try {
      const res = await apiClient.post(
        '/auth/register',
        {
          fullName: name,
          email,
          password,
          phoneNumber: phone,
        },
        { silentError: true }
      );
      const { user, accessToken, token } = res.data.data;
      const finalToken = accessToken || token;
      persistSessionToken(finalToken);
      set({ user: normalizeUser(user), token: finalToken, isLoading: false, isAuthModalOpen: false });
      syncCommerceStores();
      toast.success('Account created successfully. Check your email to verify.');
      return true;
    } catch (err) {
      set({ isLoading: false });
      toast.error(err.response?.data?.message || 'Registration failed');
      return false;
    }
  },

  firebaseLogin: async (idToken, targetRole = 'CUSTOMER', profileDetails = {}) => {
    set({ isLoading: true });
    try {
      const res = await apiClient.post(
        '/auth/firebase-login',
        {
          idToken,
          targetRole,
          ...profileDetails,
        },
        { silentError: true }
      );
      const { user, accessToken, token } = res.data.data;
      const finalToken = accessToken || token;
      persistSessionToken(finalToken);
      set({ user: normalizeUser(user), token: finalToken, isLoading: false, isAuthModalOpen: false });
      syncCommerceStores();
      toast.success(`Welcome to Hayroo, ${user.fullName || 'Shopper'}.`);
      return true;
    } catch (err) {
      set({ isLoading: false });
      toast.error(err.response?.data?.message || 'Firebase authentication failed');
      return false;
    }
  },

  updateProfile: async (profileData) => {
    try {
      const res = await apiClient.put('/users/profile', {
        fullName: profileData.fullName || profileData.name,
        phoneNumber: profileData.phoneNumber !== undefined ? profileData.phoneNumber : profileData.phone,
      });
      const updated = res.data?.data;
      set((state) => ({
        user: normalizeUser({
          ...(state.user || {}),
          ...updated,
        }),
      }));
      return true;
    } catch {
      return false;
    }
  },

  addAddress: async (addressData) => {
    try {
      const res = await apiClient.post('/users/addresses', {
        addressLine1: addressData.addressLine1 || addressData.street,
        city: addressData.city,
        state: addressData.state,
        postalCode: addressData.postalCode || addressData.pincode,
        country: addressData.country || 'India',
        isDefault: addressData.isDefault,
      });
      const addresses = res.data?.data || [];
      set((state) => ({
        user: state.user ? { ...state.user, addresses } : state.user,
      }));
      return true;
    } catch {
      return false;
    }
  },

  deleteAddress: async (addressId) => {
    try {
      const res = await apiClient.delete(`/users/addresses/${addressId}`, { silentError: true });
      const addresses = res.data?.data || [];
      set((state) => ({
        user: state.user ? { ...state.user, addresses } : state.user,
      }));
      toast.success('Address removed');
      return true;
    } catch {
      toast.error('Failed to remove address');
      return false;
    }
  },

  logout: async () => {
    try {
      await apiClient.post('/auth/logout', {}, { silentError: true });
      await logoutFirebase();
    } catch {
      // ignore
    }
    clearStoredSession();
    useCartStore.getState().clearLocalCart();
    useWishlistStore.getState().clearLocalWishlist();
    set({ user: null, token: null });
    toast.success('Signed out successfully');
  },
}));
