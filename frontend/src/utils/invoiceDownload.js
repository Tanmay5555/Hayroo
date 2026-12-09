import toast from 'react-hot-toast';
import apiClient from '../api/axios';

export const downloadGstInvoice = async (orderId) => {
  if (!orderId) return false;
  try {
    const res = await apiClient.get(`/orders/${encodeURIComponent(orderId)}/invoice`, {
      responseType: 'blob',
      silentError: true,
    });
    const blob = new Blob([res.data], { type: 'application/pdf' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Hayroo-Invoice-${orderId}.pdf`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
    toast.success(`GST Invoice for #${orderId} downloaded.`);
    return true;
  } catch (err) {
    toast.error(err.response?.data?.message || 'Unable to download GST invoice. Please try again.');
    return false;
  }
};
