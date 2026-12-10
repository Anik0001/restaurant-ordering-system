/**
 * Controlled provisioning of the FIRST owner account for a real Firebase project.
 * There is no public registration. Further administrators are created by an owner
 * from Admin → Settings.
 *
 * Prerequisites: `gcloud auth application-default login` with an account that has
 * Firebase Admin rights on the project.
 *
 *   pnpm tsx scripts/create-owner.ts --project my-project --email owner@example.com --name "Owner Name" [--restaurant main]
 *
 * A random temporary password is printed ONCE. Sign in, then enable two-step
 * verification in Settings.
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { randomBytes } from 'node:crypto';

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : fallback;
  if (!v) throw new Error(`Missing --${name}`);
  return v;
}

async function main() {
  const projectId = arg('project');
  const email = arg('email');
  const displayName = arg('name');
  const rid = arg('restaurant', 'main');
  if (process.env.FIRESTORE_EMULATOR_HOST && !projectId.startsWith('demo-')) {
    throw new Error('FIRESTORE_EMULATOR_HOST is set; unset it to provision a real project.');
  }
  const app = initializeApp({ credential: applicationDefault(), projectId });
  const auth = getAuth(app);
  const db = getFirestore(app);
  const password = `${randomBytes(18).toString('base64url')}!9a`;
  const user = await auth.createUser({ email, password, displayName, emailVerified: false });
  await auth.setCustomUserClaims(user.uid, { restaurantId: rid, role: 'owner' });
  const root = db.collection('restaurants').doc(rid);
  await root.collection('admin_users').doc(user.uid).set({
    email,
    displayName,
    role: 'owner',
    active: true,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    createdBy: 'provisioning-script',
  });
  const settings = root.collection('settings').doc('general');
  if (!(await settings.get()).exists) {
    await settings.set({
      restaurantName: 'My Restaurant',
      tagline: '',
      currency: 'MYR',
      timezone: 'Asia/Kuala_Lumpur',
      acceptingOrders: false,
      deliveryFee: 0,
      paymentTimeoutMinutes: 15,
      announcement: '',
      contactInformation: { phone: '', email: '', whatsapp: '', address: '' },
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  await root.collection('audit_logs').add({
    administratorId: 'provisioning-script',
    administratorEmail: '',
    action: 'admin_user.created',
    targetCollection: 'admin_users',
    targetDocumentId: user.uid,
    previousValues: null,
    newValues: { email, role: 'owner' },
    timestamp: FieldValue.serverTimestamp(),
    requestId: 'provisioning',
  });
  console.info(`Owner created: ${email}\nTemporary password (shown once): ${password}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
