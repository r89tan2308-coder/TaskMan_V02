import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Retro3DLazyBoundaryProps {
  resetKey: string;
  onError: (error: Error) => void;
  children: ReactNode;
}

interface Retro3DLazyBoundaryState {
  error: Error | null;
}

/**
 * Small eager boundary around the lazy Three/R3F chunk. This file deliberately
 * has no renderer imports, so unsupported devices can remain on the WebP/DOM
 * fallback without downloading the 3D runtime.
 */
export class Retro3DLazyBoundary extends Component<
  Retro3DLazyBoundaryProps,
  Retro3DLazyBoundaryState
> {
  state: Retro3DLazyBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): Retro3DLazyBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    this.props.onError(error);
  }

  componentDidUpdate(previousProps: Retro3DLazyBoundaryProps) {
    if (previousProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    return this.state.error ? null : this.props.children;
  }
}
