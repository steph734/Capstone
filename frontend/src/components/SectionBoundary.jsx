import { Component } from 'react'

// Catches a render error inside one page section and shows a calm error card with Retry instead of a blank page.
// `resetKey` changing (for example new data after Retry) clears the error.
export default class SectionBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { failed: false, key: props.resetKey }
  }
  static getDerivedStateFromError() { return { failed: true } }
  static getDerivedStateFromProps(props, state) {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null
  }
  componentDidCatch(error) { console.error(`[${this.props.name || 'section'}] could not render:`, error) }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="pf-card pf-error" role="alert">
        <span>{this.props.message || 'Something went wrong showing this page.'}</span>
        {this.props.onRetry && <button type="button" className="pf-btn sm" onClick={() => { this.setState({ failed: false }); this.props.onRetry() }}>Retry</button>}
      </div>
    )
  }
}
