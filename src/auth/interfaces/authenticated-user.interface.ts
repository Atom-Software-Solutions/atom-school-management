export interface AuthenticatedUser {
  id: string;
  email: string;
  email_verified?: boolean;
  first_name: string;
  last_name: string;
  role: string;
  /** The account's own role; `role` is the role at the acting school */
  account_role?: string;
  school_id?: string | null; // Tenant identifier (null for SUPER_ADMIN, undefined if not set)
  phone: string | null;
  is_active: boolean;
  approval_status?: string;
  last_login: Date | null;
  created_at: Date;
  updated_at: Date;
}
