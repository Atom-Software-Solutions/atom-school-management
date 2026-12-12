export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  school_id?: string; // Tenant identifier (null for SUPER_ADMIN)
  jti?: string;
  /** When the person signed in (seconds). Kept through refreshes: the 12-hour limit counts from it. */
  auth_time?: number;
  /** Refresh tokens only: the access session issued with it, whose activity decides idleness */
  access_jti?: string;
  type?: 'refresh';
}
