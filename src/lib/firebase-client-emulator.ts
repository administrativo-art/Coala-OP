function port(value: string | undefined, fallback: number) {
  if (process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR !== 'true') return fallback;
  if (!value) return fallback;
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) throw new Error('Porta local do emulador inválida.');
  return parsed;
}

// Only used inside the explicit emulator branch. The host always stays on loopback.
export const clientFirestoreEmulatorPort = port(process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT, 8080);
export const clientAuthEmulatorPort = port(process.env.NEXT_PUBLIC_AUTH_EMULATOR_PORT, 9099);
