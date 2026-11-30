# Bijli

Bijli is an Android app for estimating and understanding electricity bills in Pakistan. It includes a bill calculator, a reference-number bill lookup, meter tracking, appliance estimates, and calculation history.

<p align="center">
  <img src="docs/screenshot.webp" alt="Bijli app screenshot" width="320" />
</p>

## Features

- **Bill calculator**: Estimate bills using slab-based or flat-rate mode, with support for FPA, GST, duty, fixed charges, surcharges, income tax, protected/non-protected options, and net-metering inputs.
- **My bill**: Look up a 14-digit reference number through CCMS JSON. For the full official PITC bill, the app shows the provider CAPTCHA and continues only after the user enters it manually.
- **Meter**: Save previous and current readings to estimate units used.
- **Devices**: Estimate monthly consumption from appliance wattage, quantity, and daily hours.
- **History**: Save and revisit previous calculations.
- **Local storage**: Calculator, meter, device, and saved bill data stay on the device.

## Tech stack

- React 19 + TypeScript
- Vite
- Tailwind CSS v4
- Framer Motion
- Capacitor (Android)
- Vitest + Testing Library

## Development

Requirements:

- Node.js 20+
- npm

Install and run:

```sh
npm install
npm run dev
```

Useful commands:

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

## Android build

The Android project lives in `android/`. To sync web assets and build a debug APK:

```sh
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```

On Windows PowerShell:

```powershell
npm run build
npx cap sync android
cd android
.\gradlew.bat assembleDebug
```

The debug APK is generated at `android/app/build/outputs/apk/debug/app-debug.apk`.

## Privacy

- Bill lookups are made directly from the app to PITC/CCMS endpoints.
- There is no custom backend in this repository for bill fetching or CAPTCHA solving.
- The full official bill flow uses the provider CAPTCHA and requires manual user input.
- Saved calculator, meter, device, history, and bill data stays in local device storage unless cleared by the user.

## AI and assets

- AI coding tools were used during development for coding assistance, debugging, refactoring, and documentation drafting. Product decisions, testing, and final changes were reviewed by the team.
- The Bijli brand artwork (wordmark/logo, icon, and splash artwork) was hand-drawn by the team. Third-party fonts and open-source libraries are credited separately.

## Credits

- [Manrope](https://fonts.google.com/specimen/Manrope) by Mikhail Sharanda / The Manrope Project Authors, licensed under the SIL Open Font License 1.1. See `public/fonts/OFL.txt`.
- Electricity bill data is fetched from public PITC/CCMS endpoints when requested by the user.
- Open-source dependencies are listed in `package.json`.

## Project context

Bijli was created as a submission for [Pak Pixels](https://pakpixels.pk/), a beginner-friendly hackathon for students in Pakistan.