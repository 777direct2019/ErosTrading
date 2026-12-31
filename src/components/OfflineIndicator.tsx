import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';

export function OfflineIndicator() {
  const [online, setOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (online) return null;

  return (
    <div
      role="status"
      className="fixed bottom-[76px] left-3 z-50 flex items-center gap-2 rounded-xl border border-[#F59E0B]/50 bg-[#231B0E]/95 px-3.5 py-2 text-[12px] font-semibold text-[#FCD34D] shadow-xl backdrop-blur-md md:bottom-4 md:left-4"
    >
      <WifiOff className="h-4 w-4 shrink-0" />
      <span>Нет сети — показан интерфейс без живых котировок</span>
    </div>
  );
}
