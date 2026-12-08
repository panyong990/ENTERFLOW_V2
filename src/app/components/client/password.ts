import { api } from '../../api/client';
import { newPasswordError, passwordMaximum } from '../../lib/registrationPolicy.mjs';

export function passwordValidation(currentPassword: string, newPassword: string, confirmation: string): string {
  if (!currentPassword || [...currentPassword].length > passwordMaximum) return 'Current password is required and must be at most 1024 characters';
  const passwordError = newPasswordError(newPassword);
  if (passwordError) return passwordError;
  if (newPassword !== confirmation) return 'Passwords do not match';
  if (currentPassword === newPassword) return 'New password must differ from your current password';
  return '';
}

export async function changeClientPassword(currentPassword: string, newPassword: string) {
  // Passwords remain transient and retain every character, including surrounding whitespace.
  await api('/api/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
}
