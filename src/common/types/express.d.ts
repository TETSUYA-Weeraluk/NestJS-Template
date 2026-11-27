import type { AuthenticatedUser } from './auth.types';

declare global {
  namespace Express {
    interface Request {
      /** ตั้งโดย requestContext() ทุก request */
      requestId?: string;
    }

    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface User extends AuthenticatedUser {}
  }
}

export {};
