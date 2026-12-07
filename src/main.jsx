import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'

import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  ArcElement,
  Title,
  Tooltip,
  Legend
);

// Global Chart settings
ChartJS.defaults.font.family = "'Inter', sans-serif";
ChartJS.defaults.color = '#9ca3af';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    console.error('PRO Finances ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F9F8F6] flex items-center justify-center p-6 font-sans text-gray-800">
          <div className="bg-white border border-gray-200 rounded-2xl shadow-lg max-w-md w-full p-8 text-center">
            <h1 className="text-xl font-semibold text-gray-800 mb-2">Algo inesperado aconteceu</h1>
            <p className="text-sm text-gray-500 mb-6">
              Ocorreu um erro ao renderizar esta tela. Seus dados continuam salvos com segurança.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-6 py-2.5 bg-[#C87941] hover:bg-[#b06a39] text-white rounded-md text-sm font-medium transition-colors shadow-sm"
            >
              Recarregar Sistema
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)
