import { AuthenticationDetails, CognitoUser, CognitoUserPool, CognitoUserSession } from 'amazon-cognito-identity-js';
import { env } from './env';

/** Central Coordinator sign-in against the Cognito user pool (SRP; no client secret). */
const pool = new CognitoUserPool({ UserPoolId: env.cognitoUserPoolId, ClientId: env.cognitoClientId });

export function signIn(username: string, password: string): Promise<void> {
  const user = new CognitoUser({ Username: username, Pool: pool });
  return new Promise((resolve, reject) => {
    user.authenticateUser(new AuthenticationDetails({ Username: username, Password: password }), {
      onSuccess: () => resolve(),
      onFailure: (err: Error) => reject(err),
      newPasswordRequired: () => reject(new Error('This account needs a new password. Ask an administrator to reset it.')),
    });
  });
}

export function signOut(): void {
  pool.getCurrentUser()?.signOut();
}

/** Returns a valid access token (refreshing if needed), or null when nobody is signed in. */
export function getAccessToken(): Promise<string | null> {
  const user = pool.getCurrentUser();
  if (!user) return Promise.resolve(null);
  return new Promise((resolve) => {
    user.getSession((err: Error | null, session: CognitoUserSession | null) => {
      resolve(!err && session?.isValid() ? session.getAccessToken().getJwtToken() : null);
    });
  });
}

export function currentUsername(): string | null {
  return pool.getCurrentUser()?.getUsername() ?? null;
}
