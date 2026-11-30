import { useEffect, useState } from "react";
import { X, CheckCheck } from "lucide-react";
import { apiRequest } from "../api";
import { NotificationItem } from "../types";

interface Props {
  onClose: () => void;
  onReadAll: () => void;
}

export function NotificationsModal({ onClose, onReadAll }: Props) {
  const [items, setItems] = useState<NotificationItem[]>([]);

  useEffect(() => {
    apiRequest<NotificationItem[]>("/notifications").then(setItems).catch(() => {});
  }, []);

  const markRead = async () => {
    await apiRequest("/notifications/read", { method: "POST" });
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    onReadAll();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-semibold">Уведомления</h3>
          <div className="flex items-center gap-2">
            <button
              onClick={markRead}
              className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
            >
              <CheckCheck className="h-3.5 w-3.5" /> Прочитать
            </button>
            <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-800">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="max-h-80 space-y-2 overflow-y-auto">
          {items.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">Пока нет уведомлений</p>
          ) : (
            items.map((n) => (
              <div
                key={n.id}
                className={`rounded-xl border p-3 text-xs ${
                  n.is_read
                    ? "border-slate-800 bg-slate-950/60 text-slate-400"
                    : "border-blue-500/40 bg-blue-950/20 text-slate-200"
                }`}
              >
                <div className="font-semibold">{n.type}</div>
                <div className="mt-1 opacity-80">{JSON.stringify(n.payload)}</div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
