import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, patch, post } from '../../lib/api';
import { useAuth } from '../../lib/auth';

import { Button, Checkbox, ErrorBox, Field, Input, Loading, Modal, Select, Textarea } from '../../components/ui';
import { Header, adminLinks } from '../../components/Header';
import { CredentialsDialog } from './credentials';

export function AdminPeople() {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const q = useQuery({ queryKey: ['users', search, role], queryFn: () => get(`/admin/users?q=${encodeURIComponent(search)}&role=${role}`) });
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [creds, setCreds] = useState([]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });
  const update = useMutation({ mutationFn: ({ id, body }) => patch(`/admin/users/${id}`, body), onSuccess: refresh });
  const reset = useMutation({
    mutationFn: (u) => post(`/admin/users/${u.id}/reset-password`, {}).then((r) => ({ ...u, password: r.password })),
    onSuccess: (u) => setCreds([{ name: u.name, email: u.email, scholarNo: u.scholarNo, password: u.password }]),
  });

  return (
    <div className="min-h-screen">
      <Header links={adminLinks} />
      <main className="mx-auto max-w-[1200px] px-8 pt-10 pb-16">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-4xl font-bold" style={{ fontStretch: '114%' }}>
            People
          </h1>
          <div className="flex gap-3">
            <Button variant="outline" onClick={() => setImporting(true)}>
              Import CSV
            </Button>
            <Button onClick={() => setAdding(true)}>Add a person</Button>
          </div>
        </div>
        <div className="mb-5 flex flex-wrap gap-3">
          <Input
            placeholder="Search name, email or scholar number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-md"
            aria-label="Search"
          />
          <Select value={role} onChange={(e) => setRole(e.target.value)} className="!w-auto" aria-label="Role">
            <option value="">Everyone</option>
            <option value="PARTICIPANT">Participants</option>
            <option value="ADMIN">Admins</option>
          </Select>
        </div>
        <ErrorBox error={update.error ?? reset.error} />
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} />
        ) : (
          <div className="relative overflow-x-auto rounded-xl bg-white">
            <table className="w-full min-w-[820px] border-separate border-spacing-0 text-left">
              <thead>
                <tr className="text-[15px] text-muted">
                  {['Name', 'Email', 'Scholar no.', 'Role', 'Status', ''].map((h) => (
                    <th key={h} className="border-b border-line px-4 py-3 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {q.data.users.map((u) => (
                  <tr key={u.id} className={u.disabled ? 'text-muted' : ''}>
                    <td className="border-b border-line px-4 py-3 font-semibold">{u.name}</td>
                    <td className="border-b border-line px-4 py-3">{u.email}</td>
                    <td className="nums border-b border-line px-4 py-3">{u.scholarNo ?? '—'}</td>
                    <td className="border-b border-line px-4 py-3">{u.role === 'ADMIN' ? 'Admin' : 'Participant'}</td>
                    <td className="border-b border-line px-4 py-3">
                      {u.disabled ? 'Switched off' : u.mustChangePassword ? 'First password' : 'Active'}
                    </td>
                    <td className="border-b border-line px-4 py-3 text-right">
                      {u.id !== me?.id && (
                        <span className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              if (confirm(`Give ${u.name} a new first password? They will be signed out.`)) reset.mutate(u);
                            }}
                          >
                            Reset password
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: u.id, body: { disabled: !u.disabled } })}>
                            {u.disabled ? 'Switch on' : 'Switch off'}
                          </Button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
      {adding && (
        <AddPerson
          onClose={() => setAdding(false)}
          onDone={(c) => {
            setAdding(false);
            setCreds([c]);
            refresh();
          }}
        />
      )}
      {importing && (
        <ImportPeople
          onClose={() => setImporting(false)}
          onDone={(c) => {
            setImporting(false);
            setCreds(c);
            refresh();
          }}
        />
      )}
      {creds.length > 0 && <CredentialsDialog list={creds} onClose={() => setCreds([])} />}
    </div>
  );
}

/** Email is optional: only offered when the server has SMTP_URL set. */
const useMail = () => useQuery({ queryKey: ['mail'], queryFn: () => get('/admin/mail'), staleTime: 60_000 });

function AddPerson({ onClose, onDone }) {
  const [f, setF] = useState({ name: '', email: '', scholarNo: '', role: 'PARTICIPANT' });
  const mail = useMail();
  const [sendEmail, setSendEmail] = useState(true);
  const add = useMutation({
    mutationFn: () => post('/admin/users', { ...f, sendEmail: !!mail.data?.enabled && sendEmail }),
    onSuccess: (r) => onDone({ name: r.user.name, email: r.user.email, scholarNo: r.user.scholarNo, password: r.password }),
  });
  const fields = add.error instanceof ApiError ? (add.error.data.fields ?? {}) : {};
  return (
    <Modal title="Add a person" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <ErrorBox error={add.error} />
        <Field label="Full name" error={fields.name}>
          {(id) => <Input id={id} required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}
        </Field>
        <Field label="Email" error={fields.email}>
          {(id) => <Input id={id} type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}
        </Field>
        <Field label="Scholar number" hint="Optional." error={fields.scholarNo}>
          {(id) => <Input id={id} value={f.scholarNo} onChange={(e) => setF({ ...f, scholarNo: e.target.value })} />}
        </Field>
        <Field label="Role">
          {(id) => (
            <Select id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
              <option value="PARTICIPANT">Participant</option>
              <option value="ADMIN">Admin</option>
            </Select>
          )}
        </Field>
        {mail.data?.enabled && <Checkbox label="Email them their sign-in details" checked={sendEmail} onChange={setSendEmail} />}
        <div className="flex gap-3">
          <Button type="submit" busy={add.isPending}>
            Add
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ImportPeople({ onClose, onDone }) {
  const [csv, setCsv] = useState('');
  const mail = useMail();
  const [sendEmail, setSendEmail] = useState(true);
  const imp = useMutation({
    mutationFn: () => post('/admin/users/import', { csv, sendEmail: !!mail.data?.enabled && sendEmail }),
    onSuccess: (r) => onDone(r.created),
  });
  const rows = imp.error instanceof ApiError && Array.isArray(imp.error.data.errors) ? imp.error.data.errors : [];
  return (
    <Modal title="Import people from CSV" onClose={onClose} wide>
      <p className="mb-3 text-sub">
        Columns <code className="font-mono">name, email, scholar_no</code>. Existing emails are skipped. New accounts get a first password, shown
        once.
      </p>
      <input
        type="file"
        accept=".csv,text/csv"
        className="mb-2 block"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) setCsv(await f.text());
        }}
      />
      <Textarea rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} className="font-mono text-sm" aria-label="CSV" />
      {rows.length > 0 ? (
        <ul className="mt-3 list-disc pl-5 text-danger">
          {rows.slice(0, 20).map((r) => (
            <li key={r.row + r.message}>
              Row {r.row}: {r.message}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-3">
          <ErrorBox error={imp.error} />
        </div>
      )}
      {mail.data?.enabled ? (
        <div className="mt-3">
          <Checkbox
            label="Email each new person their sign-in details"
            hint="Sent in the background. The passwords are also shown to you once."
            checked={sendEmail}
            onChange={setSendEmail}
          />
        </div>
      ) : (
        <p className="mt-3 text-[15px] text-muted">Tip: set SMTP_URL in the server's .env to email sign-in details automatically.</p>
      )}
      <div className="mt-4 flex gap-3">
        <Button busy={imp.isPending} disabled={!csv.trim()} onClick={() => imp.mutate()}>
          Import
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}
