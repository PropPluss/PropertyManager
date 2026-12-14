import { Component } from 'react'

export class MapErrorBoundary extends Component {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="map-load-error">
          <p className="error-message" role="alert">Harta nu a putut fi încărcată.</p>
          <button className="secondary-button compact-button" type="button" onClick={() => window.location.reload()}>
            Reîncarcă aplicația
          </button>
        </div>
      )
    }

    return this.props.children
  }
}
