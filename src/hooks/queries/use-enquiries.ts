import { useMutation } from '@tanstack/react-query';
import { env } from '../../config/env';
import { authHeaders } from '../../lib/api';

const API_BASE = env.apiUrl;

export interface CreateEnquiryInput {
  product_id: string;
  subject: string;
  suppliers: string[];
}

export interface Enquiry {
  id: string;
  user_id: string;
  product_id: string;
  subject: string;
  suppliers: string[];
  created_at: string;
}

export function useCreateEnquiry() {
  return useMutation<Enquiry, Error, CreateEnquiryInput>({
    mutationFn: async (input) => {
      const headers = await authHeaders();
      const res = await fetch(`${API_BASE}/api/enquiries`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(detail || `Failed to send enquiry (${res.status})`);
      }
      return res.json();
    },
  });
}
