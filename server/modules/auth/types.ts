export type Role = 'member' | 'staff' | 'admin';

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}
