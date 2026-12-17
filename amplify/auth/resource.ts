import { defineAuth, secret } from '@aws-amplify/backend';

import { postConfirmation } from './post-confirmation/resource';

/**
 * F1 sign-in: email + password (6-digit code) and Google through Cognito managed login.
 * Google's client id/secret are Amplify secrets (`npx ampx sandbox secret set ...`), never in the repo.
 * The app's `supermom://` scheme receives the OAuth redirect.
 */
export const auth = defineAuth({
  loginWith: {
    email: {
      verificationEmailStyle: 'CODE',
      verificationEmailSubject: 'Your Supermom verification code',
      verificationEmailBody: (createCode) =>
        `Welcome to Supermom! Your verification code is ${createCode()}. It expires in 24 hours.`,
    },
    externalProviders: {
      google: {
        clientId: secret('GOOGLE_CLIENT_ID'),
        clientSecret: secret('GOOGLE_CLIENT_SECRET'),
        scopes: ['openid', 'email', 'profile'],
        attributeMapping: {
          email: 'email',
          emailVerified: 'email_verified',
          fullname: 'name',
          profilePicture: 'picture',
        },
      },
      callbackUrls: ['supermom://auth/'],
      logoutUrls: ['supermom://auth/signout/'],
    },
  },
  userAttributes: {
    fullname: { mutable: true, required: false },
    profilePicture: { mutable: true, required: false },
  },
  triggers: {
    postConfirmation,
  },
});
