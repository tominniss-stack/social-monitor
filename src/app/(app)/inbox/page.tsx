import { Navbar } from '@/components/Navbar';
import { InboxView } from '@/components/InboxView';

export default function InboxPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <InboxView />
    </div>
  );
}
