import React from 'react';
import { Link } from 'react-router-dom';

export default function AppFooter() {
  return (
    <footer className="border-t border-border-subtle bg-background px-md py-md lg:ml-52 lg:px-xl">
      <div className="mx-auto flex max-w-7xl flex-col gap-sm text-caption text-on-surface-muted sm:flex-row sm:items-center sm:justify-between">
        <p>© {new Date().getFullYear()} SSMS · Smart Security & Management System</p>
        <nav aria-label="Footer navigation">
          <ul className="flex flex-wrap items-center gap-md">
            <li><Link to="/dashboard" className="hover:text-primary">Overview</Link></li>
            <li><Link to="/logs" className="hover:text-primary">Activity log</Link></li>
            <li><span>Images processed transiently</span></li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
