import { Role } from '@prisma/client';

export interface UserResponse {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  role: Role;
  phone: string | null;
  is_active: boolean;
  email_verified?: boolean;
  verification_token?: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface UserWithPassword extends UserResponse {
  password_hash: string;
  approval_status?: string;
  last_login: Date | null;
  /** When the last reset link expires (sent 1 hour before); for the reset-email cooldown */
  password_reset_expires?: Date | null;
}
