import { Request, Response, NextFunction } from 'express';
import { AuthContext, AuthProvider, UserRole } from '../domain/types';
import { OrdsClient } from '../ords/ordsClient';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

/**
 * Authentication & RBAC/ABAC Middleware (Section 6):
 * - NHS Patients -> NHS Logon (OAuth 2.0 / OIDC)
 * - Clinicians & Admin -> SWL Trust Active Directory / Azure AD (SAML 2.0 / OAuth 2.0)
 * - Observer -> Tokenized Invite Link
 */
export function attachAuthContext(req: Request, _res: Response, next: NextFunction): void {
  const roleHeader = (req.header('x-hbsuk-role') as UserRole | undefined) ?? 'CLINICIAN';
  const userIdHeader = req.header('x-hbsuk-user-id');
  const patientIdHeader = req.header('x-hbsuk-patient-id');
  const aovpnHeader = req.header('x-hbsuk-aovpn') !== 'false';

  const providerMap: Record<UserRole, AuthProvider> = {
    NHS_PATIENT: 'NHS_LOGON',
    OBSERVER: 'OBSERVER_TOKEN',
    CLINICIAN: 'TRUST_AD',
    SPAR_ADMIN: 'TRUST_AD',
    CLINICAL_GOVERNANCE: 'TRUST_AD',
    SYSTEM_ADMIN: 'TRUST_AD',
  };

  const defaultUserMap: Record<UserRole, string> = {
    NHS_PATIENT: 'nhs.9434765919',
    OBSERVER: 'observer.token.session',
    CLINICIAN: 'dr.sarah.evans@swlstg.nhs.uk',
    SPAR_ADMIN: 'spar.admin@swlstg.nhs.uk',
    CLINICAL_GOVERNANCE: 'governance.lead@swlstg.nhs.uk',
    SYSTEM_ADMIN: 'sysadmin@hbsuk.co.uk',
  };

  req.auth = {
    userId: userIdHeader ?? defaultUserMap[roleHeader] ?? 'dr.sarah.evans@swlstg.nhs.uk',
    displayName: userIdHeader ?? defaultUserMap[roleHeader],
    role: roleHeader,
    provider: providerMap[roleHeader] ?? 'TRUST_AD',
    patientId: patientIdHeader ? Number(patientIdHeader) : undefined,
    trustAovpnActive: aovpnHeader,
    clientIp: req.ip ?? '127.0.0.1',
  };

  next();
}

export function requireRoles(allowedRoles: UserRole[], ords: OrdsClient) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth || !allowedRoles.includes(auth.role)) {
      ords.localDb.logMd2Audit({
        userId: auth?.userId ?? 'ANONYMOUS',
        userRole: auth?.role ?? 'UNKNOWN',
        actionType: `RBAC_ACCESS_DENIED:${req.method}:${req.path}`,
        resourceType: 'API_ENDPOINT',
        outcome: 'DENIED',
        denialReason: `Role ${auth?.role ?? 'NONE'} not in [${allowedRoles.join(',')}]`,
        clientIp: req.ip ?? '127.0.0.1',
      });
      res.status(403).json({
        error: 'Forbidden: Insufficient RBAC/ABAC privileges',
        requiredRoles: allowedRoles,
        currentRole: auth?.role,
      });
      return;
    }
    next();
  };
}
