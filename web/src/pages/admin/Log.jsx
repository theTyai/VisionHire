import { useQuery } from '@tanstack/react-query';
import { get } from '../../lib/api';
import { dateTimeOf } from '../../lib/time';
import { ErrorBox, Loading } from '../../components/ui';
import { Header, adminLinks } from '../../components/Header';

export function AdminLog() {
  const q = useQuery({ queryKey: ['log'], queryFn: () => get('/admin/log') });
  return (
    <div className="min-h-screen">
      <Header links={adminLinks} />
      <main className="mx-auto max-w-[1200px] px-8 pt-10 pb-16">
        <h1 className="mb-2 text-4xl font-bold" style={{ fontStretch: '114%' }}>
          Activity log
        </h1>
        <p className="mb-6 text-sub">Everything admins changed, newest first. Useful when someone asks "who changed this?".</p>
        {q.isPending ? (
          <Loading />
        ) : q.error ? (
          <ErrorBox error={q.error} />
        ) : (
          <div className="relative overflow-x-auto rounded-xl bg-white">
            <table className="w-full min-w-[760px] border-separate border-spacing-0 text-left">
              <thead>
                <tr className="text-[15px] text-muted">
                  {['When', 'Who', 'What', 'Details'].map((h) => (
                    <th key={h} className="border-b border-line px-4 py-3 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {q.data.log.map((e) => (
                  <tr key={e.id}>
                    <td className="border-b border-line px-4 py-2.5 whitespace-nowrap">{dateTimeOf(e.createdAt)}</td>
                    <td className="border-b border-line px-4 py-2.5">{e.adminName ?? '—'}</td>
                    <td className="border-b border-line px-4 py-2.5 font-mono text-sm">{e.action}</td>
                    <td className="border-b border-line px-4 py-2.5 font-mono text-sm text-muted">
                      {Object.keys(e.detail).length ? JSON.stringify(e.detail) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}
