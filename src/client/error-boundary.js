const MAX_DIAGNOSTIC_ENTRIES = 50;
const DIAGNOSTIC_BUFFER = [];

export function recordPluginDiagnostic(slot, error, meta = null) {
  const entry = {
    time: new Date().toISOString(),
    slot: String(slot || 'unknown'),
    message: error instanceof Error ? error.message : String(error || 'Unknown error'),
    stack: error instanceof Error && typeof error.stack === 'string'
      ? error.stack.split('\n').slice(0, 6).join('\n')
      : '',
    ...(meta ? { meta } : {}),
  };
  DIAGNOSTIC_BUFFER.push(entry);
  if (DIAGNOSTIC_BUFFER.length > MAX_DIAGNOSTIC_ENTRIES) {
    DIAGNOSTIC_BUFFER.splice(0, DIAGNOSTIC_BUFFER.length - MAX_DIAGNOSTIC_ENTRIES);
  }
  if (typeof window !== 'undefined') {
    try {
      window.__DSH_MARGIN_DIAGNOSTICS__ = DIAGNOSTIC_BUFFER;
    } catch {
      // Ignore read-only global environments.
    }
  }
  return entry;
}

export function getPluginDiagnostics() {
  return [...DIAGNOSTIC_BUFFER];
}

export function createSlotBoundary(React) {
  const h = React.createElement;

  if (typeof React.Component !== 'function') {
    return function wrapSlotComponent(Component) {
      return Component;
    };
  }

  class PluginSlotErrorBoundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { error: null, resetKey: props.resetKey };
    }

    static getDerivedStateFromError(error) {
      return { error: error || new Error('Plugin slot render error') };
    }

    static getDerivedStateFromProps(props, state) {
      if (state.error && props.resetKey !== state.resetKey) {
        return { error: null, resetKey: props.resetKey };
      }
      if (props.resetKey !== state.resetKey) {
        return { resetKey: props.resetKey };
      }
      return null;
    }

    componentDidCatch(error) {
      recordPluginDiagnostic(this.props.slotName, error);
    }

    render() {
      if (this.state.error) {
        if (typeof this.props.renderFallback === 'function') {
          try {
            return this.props.renderFallback(this.state.error);
          } catch {
            return null;
          }
        }
        return null;
      }
      return this.props.children;
    }
  }

  return function wrapSlotComponent(Component, { slotName, getResetKey, fallback } = {}) {
    function GuardedSlotComponent(props) {
      const resetKey = typeof getResetKey === 'function'
        ? getResetKey(props)
        : (props?.sessionId ?? props?.node?.key ?? '');
      const renderFallback = typeof fallback === 'function'
        ? (err) => fallback(props, err)
        : null;
      return h(PluginSlotErrorBoundary, {
        slotName: slotName || Component.displayName || Component.name || 'dsh-margin',
        resetKey,
        renderFallback,
      }, h(Component, props));
    }
    GuardedSlotComponent.displayName = `Guarded(${slotName || Component.displayName || Component.name || 'Slot'})`;
    return GuardedSlotComponent;
  };
}
