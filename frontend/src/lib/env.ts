function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing ${name}. Copy frontend/.env.example to frontend/.env.local.`);
  return value;
}

export const env = {
  apiBaseUrl: required('VITE_API_BASE_URL', import.meta.env.VITE_API_BASE_URL),
  cognitoUserPoolId: required('VITE_COGNITO_USER_POOL_ID', import.meta.env.VITE_COGNITO_USER_POOL_ID),
  cognitoClientId: required('VITE_COGNITO_CLIENT_ID', import.meta.env.VITE_COGNITO_CLIENT_ID),
  mapplsKey: required('VITE_MAPPLS_KEY', import.meta.env.VITE_MAPPLS_KEY),
};
