import { useEffect, useMemo, useState } from 'react';
import { orderBy, query } from 'firebase/firestore';
import { multiFactor, TotpMultiFactorGenerator, type TotpSecret } from 'firebase/auth';
import {
  ADMIN_ROLES,
  type AdminRole,
  type AdminUser,
  type RestaurantSettings,
} from '@ro/shared-types';
import { formatMYR, parseRinggitToSen } from '@ro/validation';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Field,
  Input,
  NativeSelect,
  Switch,
  Label,
  Textarea,
  toast,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { useLiveDoc, useLiveQuery, type WithId } from '../hooks/useFirestore';
import { useAction } from '../hooks/useAction';
import { useAuth } from '../hooks/useAuth';
import { callAdmin, errorMessage } from '../services/adminApi';
import { col, settingsRef } from '../services/collections';

export default function SettingsPage() {
  const { can } = useAuth();
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-4 lg:grid-cols-2">
        <RestaurantSettingsCard editable={can('owner')} />
        <MfaCard />
        {can('owner') ? <AdminUsersCard /> : null}
      </div>
    </>
  );
}

function RestaurantSettingsCard({ editable }: { editable: boolean }) {
  const ref = useMemo(() => settingsRef(), []);
  const { data } = useLiveDoc<RestaurantSettings>(ref);
  const { busy, run } = useAction();
  const [form, setForm] = useState({
    restaurantName: '',
    tagline: '',
    acceptingOrders: true,
    deliveryFee: '0.00',
    paymentTimeoutMinutes: '15',
    announcement: '',
    phone: '',
    email: '',
    whatsapp: '',
    address: '',
  });
  useEffect(() => {
    if (!data) return;
    setForm({
      restaurantName: data.restaurantName,
      tagline: data.tagline ?? '',
      acceptingOrders: data.acceptingOrders,
      deliveryFee: formatMYR(data.deliveryFee).slice(2),
      paymentTimeoutMinutes: String(data.paymentTimeoutMinutes ?? 15),
      announcement: data.announcement ?? '',
      phone: data.contactInformation?.phone ?? '',
      email: data.contactInformation?.email ?? '',
      whatsapp: data.contactInformation?.whatsapp ?? '',
      address: data.contactInformation?.address ?? '',
    });
  }, [data]);
  const set =
    (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm({ ...form, [k]: e.target.value });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const fee = parseRinggitToSen(form.deliveryFee);
    if (fee === null) {
      toast.error('Delivery fee must look like 1.00');
      return;
    }
    await run(
      () =>
        callAdmin('settings.update', {
          restaurantName: form.restaurantName,
          tagline: form.tagline,
          acceptingOrders: form.acceptingOrders,
          deliveryFee: fee,
          paymentTimeoutMinutes: Number(form.paymentTimeoutMinutes),
          announcement: form.announcement,
          contactInformation: {
            phone: form.phone,
            email: form.email,
            whatsapp: form.whatsapp,
            address: form.address,
          },
        }),
      'Settings saved',
    );
  };

  return (
    <Card className="lg:row-span-2">
      <CardHeader>
        <CardTitle>Restaurant</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-3">
          <fieldset disabled={!editable} className="space-y-3">
            <div className="flex items-center gap-3 rounded-lg border p-3">
              <Switch
                id="accepting"
                checked={form.acceptingOrders}
                onCheckedChange={(v) => setForm({ ...form, acceptingOrders: v })}
              />
              <Label htmlFor="accepting">Accepting orders (master switch for all sessions)</Label>
            </div>
            <Field label="Restaurant name" htmlFor="rn">
              <Input
                id="rn"
                value={form.restaurantName}
                onChange={set('restaurantName')}
                required
              />
            </Field>
            <Field label="Tagline" htmlFor="tg">
              <Input id="tg" value={form.tagline} onChange={set('tagline')} />
            </Field>
            <Field label="Announcement banner" htmlFor="an">
              <Textarea
                id="an"
                value={form.announcement}
                onChange={set('announcement')}
                maxLength={300}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Delivery fee (RM)" htmlFor="df">
                <Input
                  id="df"
                  inputMode="decimal"
                  value={form.deliveryFee}
                  onChange={set('deliveryFee')}
                />
              </Field>
              <Field label="Payment window (minutes)" htmlFor="pt">
                <Input
                  id="pt"
                  type="number"
                  min={5}
                  max={60}
                  value={form.paymentTimeoutMinutes}
                  onChange={set('paymentTimeoutMinutes')}
                />
              </Field>
              <Field label="Contact phone" htmlFor="cp">
                <Input id="cp" value={form.phone} onChange={set('phone')} />
              </Field>
              <Field label="WhatsApp" htmlFor="cw">
                <Input id="cw" value={form.whatsapp} onChange={set('whatsapp')} />
              </Field>
            </div>
            <Field label="Contact email" htmlFor="ce">
              <Input id="ce" type="email" value={form.email} onChange={set('email')} />
            </Field>
            <Field label="Address" htmlFor="ca">
              <Textarea id="ca" value={form.address} onChange={set('address')} />
            </Field>
          </fieldset>
          {editable ? (
            <Button type="submit" disabled={busy}>
              Save settings
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">Only the owner can change settings.</p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function MfaCard() {
  const { session } = useAuth();
  const [secret, setSecret] = useState<TotpSecret | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const user = session?.user;
  const enrolled = user ? multiFactor(user).enrolledFactors : [];

  const start = async () => {
    if (!user) return;
    setBusy(true);
    try {
      const mfaSession = await multiFactor(user).getSession();
      setSecret(await TotpMultiFactorGenerator.generateSecret(mfaSession));
    } catch (err) {
      toast.error(
        (err as { code?: string }).code === 'auth/requires-recent-login'
          ? 'Please sign out and sign in again, then retry.'
          : errorMessage(err),
      );
    } finally {
      setBusy(false);
    }
  };
  const finish = async () => {
    if (!user || !secret) return;
    setBusy(true);
    try {
      await multiFactor(user).enroll(
        TotpMultiFactorGenerator.assertionForEnrollment(secret, code.trim()),
        'Authenticator app',
      );
      toast.success('Two-step verification enabled');
      setSecret(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Two-step verification</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {enrolled.length ? (
          <p>
            <Badge variant="success">Enabled</Badge> Authenticator app required at sign in.
          </p>
        ) : secret ? (
          <>
            <p>
              Add this key to Google Authenticator, Microsoft Authenticator or similar (choose
              “enter a setup key”, time-based):
            </p>
            <code className="block break-all rounded bg-muted p-2 font-mono">
              {secret.secretKey}
            </code>
            <Field label="6-digit code from the app" htmlFor="totp">
              <Input
                id="totp"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
            <Button onClick={finish} disabled={busy || code.length !== 6}>
              Verify and enable
            </Button>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">
              Strongly recommended for every administrator. Requires TOTP MFA to be enabled for the
              Firebase project (Identity Platform).
            </p>
            <Button variant="outline" onClick={start} disabled={busy}>
              Set up authenticator app
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function AdminUsersCard() {
  const { session } = useAuth();
  const q = useMemo(() => query(col.adminUsers(), orderBy('createdAt')), []);
  const { data: admins } = useLiveQuery<AdminUser>(q);
  const { busy, run } = useAction();
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<AdminRole>('staff');
  const [password, setPassword] = useState('');
  const [deactivating, setDeactivating] = useState<WithId<AdminUser> | null>(null);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await run(
      () =>
        callAdmin('adminUser.create', { email, displayName, role, temporaryPassword: password }),
      'Administrator created. Share the temporary password securely.',
    );
    if (ok) {
      setEmail('');
      setDisplayName('');
      setPassword('');
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Administrators</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="space-y-2 text-sm">
          {admins.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 rounded border p-2">
              <div className="min-w-40 flex-1">
                <div className="font-medium">{a.displayName}</div>
                <div className="text-xs text-muted-foreground">{a.email}</div>
              </div>
              <NativeSelect
                className="w-28"
                value={a.role}
                disabled={busy || a.id === session?.user.uid}
                onChange={(e) =>
                  run(
                    () =>
                      callAdmin('adminUser.update', {
                        adminId: a.id,
                        role: e.target.value as AdminRole,
                      }),
                    'Role updated',
                  )
                }
                aria-label="Role"
              >
                {ADMIN_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </NativeSelect>
              {a.id === session?.user.uid ? (
                <Badge variant="outline">You</Badge>
              ) : a.active ? (
                <Button size="sm" variant="outline" onClick={() => setDeactivating(a)}>
                  Deactivate
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => callAdmin('adminUser.update', { adminId: a.id, active: true }),
                      'Reactivated',
                    )
                  }
                >
                  Reactivate
                </Button>
              )}
            </li>
          ))}
        </ul>
        <form onSubmit={add} className="space-y-2 border-t pt-4">
          <div className="text-sm font-medium">Add administrator</div>
          <Input
            placeholder="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <Input
            placeholder="Display name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            required
            minLength={2}
          />
          <NativeSelect
            value={role}
            onChange={(e) => setRole(e.target.value as AdminRole)}
            aria-label="New administrator role"
          >
            <option value="staff">Staff — orders, stock, deliveries</option>
            <option value="manager">Manager — plus menu, sessions, buildings, payments</option>
            <option value="owner">
              Owner — everything incl. refunds, settings, administrators
            </option>
          </NativeSelect>
          <Input
            placeholder="Temporary password (min 12 characters)"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={12}
          />
          <Button type="submit" disabled={busy}>
            Create administrator
          </Button>
        </form>
      </CardContent>
      <ConfirmDialog
        open={!!deactivating}
        onOpenChange={(o) => !o && setDeactivating(null)}
        title={`Deactivate ${deactivating?.displayName ?? ''}?`}
        description="They are signed out everywhere and can no longer access the dashboard."
        confirmLabel="Deactivate"
        destructive
        busy={busy}
        onConfirm={async () => {
          if (deactivating)
            await run(
              () => callAdmin('adminUser.update', { adminId: deactivating.id, active: false }),
              'Administrator deactivated',
            );
          setDeactivating(null);
        }}
      />
    </Card>
  );
}
