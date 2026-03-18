// A printable certificate. "Print" in the browser can also save it as a PDF.
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';
import { Button, ErrorBox, Loading, Logo } from '../components/ui';

type Cert = {
  name: string; scholarNo: string | null; title: string; score: number; totalMarks: number; percent: number;
  rank: number; outOf: number; date: string; signedBy: string; certificateNo: string;
};

export function CertificatePage() {
  const { id } = useParams();
  const c = useQuery({ queryKey: ['certificate', id], queryFn: () => get<Cert>(`/assessments/${id}/certificate`), retry: false });
  if (c.isPending) return <Loading />;
  if (c.error) return <div className="mx-auto max-w-xl p-8"><ErrorBox error={c.error} /><Link to={`/exams/${id}/result`} className="mt-4 inline-block font-semibold">← Back to your result</Link></div>;
  const d = c.data;
  return (
    <div className="min-h-screen bg-page py-8 print:bg-white print:py-0">
      <div className="mx-auto mb-6 flex max-w-[1000px] justify-between px-6 print:hidden">
        <Link to={`/exams/${id}/result`} className="font-semibold">← Back to your result</Link>
        <Button onClick={() => window.print()}>Print or save as PDF</Button>
      </div>
      <article className="vc-certificate mx-auto flex aspect-[1.414] max-w-[1000px] flex-col items-center justify-between border-[14px] border-double border-brand bg-white px-16 py-12 text-center print:max-w-none print:border-[10px]">
        <Logo size={56} />
        <div>
          <p className="text-lg tracking-[.3em] text-muted uppercase">Certificate of achievement</p>
          <p className="mt-6 text-xl text-sub">This is to certify that</p>
          <h1 className="mt-2 text-5xl font-bold" style={{ fontStretch: '114%' }}>{d.name}</h1>
          {d.scholarNo && <p className="mt-1 text-sub">Scholar no. {d.scholarNo}</p>}
          <p className="mt-6 text-xl text-sub">took part in <strong className="text-ink">{d.title}</strong> and scored</p>
          <p className="mt-2 text-3xl font-bold">{d.score} / {d.totalMarks} <span className="text-xl font-semibold text-sub">({d.percent}%)</span></p>
          <p className="mt-1 text-lg text-sub">Rank {d.rank} of {d.outOf}</p>
        </div>
        <div className="flex w-full items-end justify-between text-left">
          <div>
            <div className="text-muted">Date</div>
            <div className="font-semibold">{new Date(d.date).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</div>
          </div>
          <div className="text-center">
            <div className="min-w-56 border-b-2 border-ink pb-1 text-xl font-semibold">{d.signedBy || 'Vision Club'}</div>
            <div className="mt-1 text-muted">Signed</div>
          </div>
          <div className="text-right">
            <div className="text-muted">Certificate no.</div>
            <div className="font-mono font-semibold">{d.certificateNo}</div>
          </div>
        </div>
      </article>
    </div>
  );
}
