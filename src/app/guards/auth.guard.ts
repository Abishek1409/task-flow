import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

/** Waits for the stored session to be verified before deciding, so a refresh doesn't bounce to /login. */
export const authGuard: CanActivateFn = async () => {
  const authService = inject(AuthService);
  const router = inject(Router);
  await authService.ready;
  return authService.isAuthenticated() ? true : router.createUrlTree(['/login']);
};

/** Keeps signed-in users away from the login/register pages. */
export const guestGuard: CanActivateFn = async () => {
  const authService = inject(AuthService);
  const router = inject(Router);
  await authService.ready;
  return authService.isAuthenticated() ? router.createUrlTree(['/dashboard']) : true;
};
