/** Phase 6 权限与治理的共享契约。 */

export type BiPermissionSubject = 'user' | 'role' | 'group';
export type BiPermissionObject =
  | 'datasource' | 'dataset' | 'query' | 'chart' | 'dashboard' | 'alert' | 'report';
export type BiPermissionAction = 'view' | 'edit' | 'admin' | 'sensitive';

export interface BiPermission {
  id: string;
  subjectType: BiPermissionSubject;
  subjectId: string;
  objectType: BiPermissionObject;
  objectId: string;
  action: BiPermissionAction;
}

export type BiVerificationStatus = 'unverified' | 'verified' | 'rejected';

export interface BiVerification {
  objectType: string;
  objectId: string;
  status: BiVerificationStatus;
  note?: string | null;
  verifiedBy?: string | null;
  verifiedAt?: string | null;
}

export type BiReviewStatus = 'pending' | 'approved' | 'rejected';

export interface BiReview {
  id: string;
  objectType: string;
  objectId: string;
  version: number;
  status: BiReviewStatus;
  requester: string;
  reviewer?: string | null;
  note?: string | null;
  createdAt: string;
  decidedAt?: string | null;
}

export interface BiComment {
  id: number;
  objectType: string;
  objectId: string;
  username: string;
  content: string;
  createdAt: string;
}

export interface BiLineageEdge {
  id: number;
  fromType: string;
  fromId: string;
  toType: string;
  toId: string;
}

export interface BiCatalogField {
  name: string;
  label: string;
  kind: string;
  dataType: string;
  sensitive: boolean;
  agg?: string | null;
}

export interface BiCatalogEntry {
  id: string;
  name: string;
  sourceRef: string;
  owner: string;
  fields: BiCatalogField[];
  verified?: BiVerificationStatus;
}
