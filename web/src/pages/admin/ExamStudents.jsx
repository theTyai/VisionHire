import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, del, get, post } from '../../lib/api';
import { Button, Card, Empty, ErrorBox, Loading, Notice, Textarea } from '../../components/ui';

import { CredentialsDialog } from './credentials';

export function ExamStudents({ exam }) {
  const id = exam.assessment.id;
  const qc = useQueryClient();
  const regs = useQuery({ queryKey: ['regs', id], queryFn: () => get(`/admin/assessments/${id}/registrations`) });
  const [emails, setEmails] = useState('');
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState(null);
  const [created, setCreated] = useState([]);
  const [rowErrors, setRowErrors] = useState([]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['regs', id] });
  const add = useMutation({
    mutationFn: (body) => post(`/admin/assessments/${id}/registrations`, body),
    onMutate: () => {
      setRowErrors([]);
      setResult(null);
    },
    onSuccess: (r) => {
      setResult(r);
      setCreated(r.created);
      setEmails('');
      setCsv('');
      refresh();
    },
    onError: (e) => {
      if (e instanceof ApiError && Array.isArray(e.data.errors)) setRowErrors(e.data.errors);
    },
  });
  const remove = useMutation({ mutationFn: (userId) => del(`/admin/assessments/${id}/registrations/${userId}`), onSuccess: refresh });
  const list = regs.data?.registrations ?? [];

  return (
    <div className="flex flex-wrap items-start gap-8">
      <section className="min-w-0 flex-[999_1_520px]">
        <p className="mb-4 text-sub">
          {list.length} registered · {list.filter((r) => r.started).length} started · {list.filter((r) => r.submitted).length} submitted.
          {exam.assessment.registrationOpen && (
            <>
              {' '}
              Students can also join themselves with the code <strong className="font-mono">{exam.assessment.joinCode}</strong>.
            </>
          )}
        </p>
        <ErrorBox error={remove.error} />
        {regs.isPending ? (
          <Loading />
        ) : list.length === 0 ? (
          <Empty title="Nobody registered yet">Add students on the right, or share the join code.</Empty>
        ) : (
          <div className="relative overflow-x-auto rounded-xl bg-white">
            <table className="w-full min-w-[600px] border-separate border-spacing-0 text-left">
              <thead>
                <tr className="text-[15px] text-muted">
                  {['Name', 'Scholar no.', 'Email', 'Status', ''].map((h) => (
                    <th key={h} className="border-b border-line px-4 py-3 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="border-b border-line px-4 py-3 font-semibold">{r.name}</td>
                    <td className="nums border-b border-line px-4 py-3">{r.scholarNo ?? '—'}</td>
                    <td className="border-b border-line px-4 py-3">{r.email}</td>
                    <td className="border-b border-line px-4 py-3">{r.submitted ? 'Submitted' : r.started ? 'Writing' : 'Not started'}</td>
                    <td className="border-b border-line px-4 py-3 text-right">
                      {!r.started && (
                        <Button size="sm" variant="ghost" onClick={() => remove.mutate(r.id)}>
                          Remove
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <aside className="flex min-w-0 flex-[1_1_320px] flex-col gap-6">
        {result && (
          <Notice tone="ok">
            {result.registered} registered.
            {result.missing.length > 0 && ` No account for: ${result.missing.join(', ')}. Add them with a CSV to create accounts.`}
          </Notice>
        )}
        <Card>
          <h2 className="wide mb-2 text-lg font-bold">Add existing accounts</h2>
          <p className="mb-3 text-[15px] text-muted">One email per line.</p>
          <Textarea rows={4} value={emails} onChange={(e) => setEmails(e.target.value)} aria-label="Emails" />
          <Button
            className="mt-3"
            busy={add.isPending}
            disabled={!emails.trim()}
            onClick={() =>
              add.mutate({
                emails: emails
                  .split(/[\s,;]+/)
                  .map((x) => x.trim())
                  .filter(Boolean),
              })
            }
          >
            Register
          </Button>
        </Card>
        <Card>
          <h2 className="wide mb-2 text-lg font-bold">Import a class list (CSV)</h2>
          <p className="mb-3 text-[15px] text-muted">
            Columns <code className="font-mono">name, email, scholar_no</code>. Missing accounts are created with a first password, shown once.
          </p>
          <input
            type="file"
            accept=".csv,text/csv"
            className="mb-2 block text-[15px]"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setCsv(await f.text());
            }}
          />
          <Textarea
            rows={4}
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            placeholder={'name,email,scholar_no\nAnanya Sharma,ananya@college.edu,24112011'}
            className="font-mono text-sm"
            aria-label="CSV"
          />
          {rowErrors.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-[15px] text-danger">
              {rowErrors.slice(0, 20).map((e) => (
                <li key={e.row + e.message}>
                  Row {e.row}: {e.message}
                </li>
              ))}
            </ul>
          )}
          {!rowErrors.length && <ErrorBox error={add.error} />}
          <Button className="mt-3" busy={add.isPending} disabled={!csv.trim()} onClick={() => add.mutate({ csv })}>
            Import and register
          </Button>
        </Card>
      </aside>
      {created.length > 0 && <CredentialsDialog list={created} onClose={() => setCreated([])} />}
    </div>
  );
}
