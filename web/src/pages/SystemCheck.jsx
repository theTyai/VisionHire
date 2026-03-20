// A page anyone can open before exam day to check their laptop. No sign-in needed.
import { Link } from 'react-router-dom';
import { Logo } from '../components/ui';
import { SystemCheck } from '../components/SystemCheck';

export function SystemCheckPage() {
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between bg-white px-8 py-4 max-sm:px-4">
        <Logo />
        <Link to="/login" className="font-semibold">
          Sign in
        </Link>
      </header>
      <main className="mx-auto max-w-[720px] px-6 py-10">
        <h1 className="mb-2 text-4xl font-bold" style={{ fontStretch: '114%' }}>
          Check your laptop
        </h1>
        <p className="mb-8 text-lg text-sub">
          Do this a day before the exam, on the laptop and internet you will use. Green is good; amber needs a look.
        </p>
        <div className="rounded-xl bg-white p-7">
          <SystemCheck />
        </div>
        <p className="mt-6 text-sub">
          Problems? Use a recent Chrome or Edge, close other apps using the camera, and tell an organiser before the exam starts.
        </p>
      </main>
    </div>
  );
}
