import React from 'react';
import { X } from 'lucide-react';
import { useDialog } from './useDialog';

interface DialogProps {
  title: string;
  sub?: string;
  className?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const Dialog: React.FC<DialogProps> = ({ title, sub, className = '', onClose, children }) => {
  const box = useDialog(title);
  return (
    <div className="kp-modal-backdrop" onClick={onClose}>
      <div {...box} className={`kp-modal ${className}`} onClick={(e) => e.stopPropagation()}>
        <div className="kp-modal-head">
          <div>
            <div className="kp-modal-title">{title}</div>
            {sub && <div className="kp-modal-sub">{sub}</div>}
          </div>
          <button type="button" className="kp-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="kp-modal-body">{children}</div>
      </div>
    </div>
  );
};
