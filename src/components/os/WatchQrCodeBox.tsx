import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { QrCode } from 'lucide-react';

interface WatchQrCodeBoxProps {
  url: string;
  label?: string;
}

export const WatchQrCodeBox: React.FC<WatchQrCodeBoxProps> = ({
  url,
  label = 'Mit Smartphone-Kamera oder Uhr scannen',
}) => {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(url, {
      width: 176,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((res) => {
        if (active) setDataUrl(res);
      })
      .catch(() => {
        if (active) setDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [url]);

  if (!dataUrl) {
    return (
      <div className="w-28 h-28 rounded-xl bg-white/95 border border-slate-200 flex items-center justify-center text-slate-400">
        <QrCode className="w-7 h-7" />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
      <div className="p-1.5 rounded-lg bg-white shrink-0">
        <img
          src={dataUrl}
          alt="QR-Code für $coolZz.HooD Watch"
          className="w-20 h-20 object-contain block"
        />
      </div>
      <div className="min-w-0 space-y-1 text-left">
        <div className="text-xs font-semibold text-white">{label}</div>
        <div className="text-[11px] font-mono-tabular text-cyan-300 truncate">
          {url}
        </div>
      </div>
    </div>
  );
};
