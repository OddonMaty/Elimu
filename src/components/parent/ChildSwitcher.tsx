import React from 'react';
import { useSelectedChild } from '../../hooks/useSelectedChild';

// Sélecteur d'enfant : n'apparaît que si le parent a plusieurs enfants.
export const ChildSwitcher: React.FC = () => {
  const { children, selected, select } = useSelectedChild();
  if (children.length < 2 || !selected) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-bold uppercase tracking-wider text-on-surface-variant">Enfant :</span>
      {children.map(child => (
        <button
          key={child.id}
          type="button"
          onClick={() => select(child.id)}
          className={`px-3 py-1.5 rounded-full border font-semibold transition-colors ${
            child.id === selected.id
              ? 'bg-primary text-on-primary border-primary'
              : 'bg-surface border-outline-variant text-on-surface hover:bg-surface-container-low'
          }`}
        >
          {child.firstName} {child.lastName}
        </button>
      ))}
    </div>
  );
};

// Message affiché quand aucun enfant n'est rattaché au compte.
export const NoChildNotice: React.FC = () => (
  <div className="p-6 rounded-xl border border-outline-variant bg-surface-container-lowest text-center space-y-2">
    <span className="material-symbols-outlined text-4xl text-on-surface-variant">family_restroom</span>
    <h3 className="text-lg font-black text-primary">Aucun enfant rattaché à votre compte</h3>
    <p className="text-xs text-on-surface-variant max-w-md mx-auto">
      Le secrétariat de l’école doit d’abord vous rattacher à votre enfant. Contactez l’école avec le code
      d’invitation que vous avez reçu.
    </p>
  </div>
);
