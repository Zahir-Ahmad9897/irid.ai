import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

// I02: an unknown address says so instead of silently landing on the home page.
export default function NotFoundPage() {
  const { isAuthenticated } = useAuth();
  const { pathname } = useLocation();
  const home = isAuthenticated ? '/welcome' : '/';
  return (
    <div className="auth-shell px-md py-xxl">
      <div className="auth-card auth-sheet mx-auto w-full max-w-lg">
        <header className="auth-sheet-header">
          <p className="auth-kicker">Page not found</p>
          <h1>This address does not exist</h1>
          <p>Check the address, or go back to where you started.</p>
        </header>
        <div className="auth-section">
          <p className="auth-meta">Requested: <span className="auth-mono">{pathname}</span></p>
          <Link to={home} className="ledger-button ledger-button--primary">
            {isAuthenticated ? 'Go to your workspace' : 'Go to the home page'}
          </Link>
        </div>
      </div>
    </div>
  );
}
