import { Button, Modal } from '../../components/ui';

/** Shows generated passwords once, with a CSV download to hand them out. */
export function CredentialsDialog({ list, onClose }) {
  const csv =
    'Name,Email,Scholar number,First password\n' +
    list.map((c) => [c.name, c.email, c.scholarNo ?? '', c.password].map((v) => `"${v.replace(/"/g, '""')}"`).join(',')).join('\n');
  return (
    <Modal title={`${list.length} new account${list.length === 1 ? '' : 's'}`} onClose={onClose} wide>
      <p className="mb-4 text-sub">
        These first passwords are shown <strong>only now</strong>. Download them and hand them out. Each student must choose their own password after
        signing in.
      </p>
      <a
        href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}
        download="new-accounts.csv"
        className="mb-4 inline-flex min-h-11 items-center rounded-md bg-brand px-5 font-semibold text-white no-underline hover:text-white"
      >
        Download as CSV
      </a>
      <div className="max-h-[50vh] overflow-auto rounded-md border border-line">
        <table className="w-full text-left text-[15px]">
          <thead className="sticky top-0 bg-paper">
            <tr>
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">Password</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.email} className="border-t border-line">
                <td className="px-3 py-2">{c.name}</td>
                <td className="px-3 py-2">{c.email}</td>
                <td className="px-3 py-2 font-mono">{c.password}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-5">
        <Button variant="outline" onClick={onClose}>
          I've saved them
        </Button>
      </div>
    </Modal>
  );
}
