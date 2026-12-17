# Supermom

A smart recipe book, meal log and kitchen agent. Android app (Expo + React Native) on an AWS Amplify Gen 2
backend, with an AI agent on Amazon Bedrock. Built for Winter Hacks 2026.

Full plan: [docs/supermom-project-plan.html](docs/supermom-project-plan.html).

## Project layout

```
src/app/          Expo Router screens: (tabs)/ = Today, Recipes, Ask, Log, Goals; kit.tsx = dev UI kit
src/components/   UI kit (components/ui), Mascot, ErrorBoundary, NetworkBanner, Screen
src/theme/        tokens.ts: the only place colours, spacing, radii and type are defined
src/lib/          amplify.ts (client config), later: API clients, units, dates
amplify/          Amplify Gen 2 backend (auth, data); deploy with `npx ampx sandbox`
data/             nutrition reference data (see data/README.md)
docs/             plan, task board, wireframes, demo sources
```

## Setup (Windows)

Requirements: Node 24, JDK 17, Android SDK (`ANDROID_HOME`), a phone with USB debugging, AWS CLI with a
profile that can deploy Amplify.

```powershell
. .\scripts\dev-env.ps1        # put TEMP, npm and Gradle caches on D:
npm install
npx ampx sandbox               # personal cloud backend; writes amplify_outputs.json
npx expo run:android           # build + install the dev client on the phone, then start Metro
```

After the first native build, day-to-day work only needs `npx expo start --dev-client`.
Rebuild natively (`npx expo run:android`) only after adding a package with native code or changing `app.json`.

Secrets live in `.env` (local only, gitignored) and, for the backend, in Amplify secrets
(`npx ampx sandbox secret set NAME`). Nothing secret is bundled into the app: only `EXPO_PUBLIC_*`
variables reach the client.
