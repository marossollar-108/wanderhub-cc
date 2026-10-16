import { useToast } from './toast.js';

export default function Toast() {
  const toast = useToast();
  if (!toast) return null;
  return (
    <div className="claude-toast" role="status" key={toast.id}>
      {toast.message}
    </div>
  );
}
