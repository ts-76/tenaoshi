import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react';
import { Icon } from '@astryxdesign/core/Icon';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import './toolbar-menu.css';

const edgeGap = 4;
// Subscribes to presses inside the preview, which never reach this document.
export const PreviewPresses = createContext<(listener: () => void) => () => void>(() => () => {});
const CloseMenu = createContext<() => void>(() => {});

// A labelled popover of ordinary buttons and fields. Some items own a modal
// dialog, so the closed panel stays rendered (see toolbar-menu.css) and hands
// focus back to its trigger before the item opens the dialog.
export function ToolbarMenu({
  label,
  icon,
  iconOnly = false,
  className = '',
  ref,
  children,
}: {
  label: string;
  icon: LucideIcon;
  iconOnly?: boolean;
  className?: string;
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const onPreviewPress = useContext(PreviewPresses);

  const place = useCallback(() => {
    if (!trigger.current || !panel.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const { offsetWidth } = panel.current;
    const right = Math.min(anchor.right, window.innerWidth - edgeGap);
    panel.current.style.top = `${anchor.bottom + edgeGap}px`;
    panel.current.style.left = `${Math.max(edgeGap, right - offsetWidth)}px`;
    panel.current.style.maxHeight = `${window.innerHeight - anchor.bottom - edgeGap * 2}px`;
  }, []);

  useEffect(() => {
    // Read the panel, since its toggle event arrives after it opens.
    const isOpen = () => panel.current?.matches(':popover-open');
    const stop = onPreviewPress(() => {
      if (!isOpen()) return;
      panel.current?.hidePopover();
      // Enter and Space now belong to the canvas selection, not this trigger.
      trigger.current?.blur();
    });
    let frame = 0;
    function followTrigger() {
      cancelAnimationFrame(frame);
      // The compact layout can move the trigger after this event.
      frame = requestAnimationFrame(() => {
        if (isOpen()) place();
      });
    }
    window.addEventListener('resize', followTrigger);
    return () => {
      stop();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', followTrigger);
    };
  }, [place, onPreviewPress]);

  const close = useCallback(() => {
    panel.current?.hidePopover();
    trigger.current?.focus();
  }, []);

  return (
    <div className={('toolbar-menu ' + className).trim()}>
      <button
        type="button"
        className="toolbar-menu-trigger"
        ref={(element) => {
          trigger.current = element;
          if (typeof ref === 'function') ref(element);
          else if (ref) ref.current = element;
        }}
        aria-label={label}
        title={label}
        aria-expanded={open}
        popoverTarget={id}
      >
        <Icon icon={icon} size="sm" />
        {!iconOnly && <span className="toolbar-menu-text">{label}</span>}
        {!iconOnly && <Icon icon={ChevronDown} size="xsm" />}
      </button>
      <div
        id={id}
        ref={panel}
        popover="auto"
        role="group"
        aria-label={label}
        className="toolbar-menu-panel"
        onBeforeToggle={(event) => {
          if (event.target === panel.current && event.newState === 'open') place();
        }}
        onToggle={(event) => {
          if (event.target === panel.current) setOpen(event.newState === 'open');
        }}
      >
        <CloseMenu value={close}>{children}</CloseMenu>
      </div>
    </div>
  );
}

export function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  const heading = useId();
  return (
    <div className="toolbar-menu-group" role="group" aria-labelledby={heading}>
      <span id={heading} className="toolbar-menu-heading">
        {label}
      </span>
      {children}
    </div>
  );
}

export function MenuItem({
  icon,
  label,
  detail,
  className = '',
  onClick,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: LucideIcon;
  label: string;
  detail?: ReactNode;
}) {
  const closeMenu = useContext(CloseMenu);
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className={('toolbar-menu-item ' + className).trim()}
      onClick={(event) => {
        closeMenu();
        onClick?.(event);
      }}
    >
      <Icon icon={icon} size="sm" />
      <span className="toolbar-menu-text">{label}</span>
      {detail && <span className="toolbar-menu-detail">{detail}</span>}
    </button>
  );
}
