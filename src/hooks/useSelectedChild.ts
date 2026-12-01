import { useCallback, useEffect, useState } from 'react';
import { studentService } from '../services/api';
import { useAuth } from '../context/AuthContext';
import type { Student } from '../types';

// Enfants du parent connecté : la base ne renvoie que ses propres enfants (sécurité par rôle).
// Le choix de l'enfant affiché est mémorisé dans le navigateur et partagé entre les écrans parent.
const STORAGE_KEY = 'elimu_selected_child';

let cacheUserId: string | null = null;
let cacheChildren: Student[] | null = null;
let selectedId: string | null = (() => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
})();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

export function useSelectedChild() {
  const { currentUser } = useAuth();
  const userId = currentUser?.id ?? null;
  const [, forceRender] = useState(0);
  const [loading, setLoading] = useState(cacheChildren === null || cacheUserId !== userId);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const listener = () => forceRender(n => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    if (cacheUserId === userId && cacheChildren !== null) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    studentService
      .getStudents()
      .then(list => {
        cacheUserId = userId;
        cacheChildren = list;
        if (!cancelled) {
          setError(null);
          setLoading(false);
        }
        emit();
      })
      .catch(err => {
        if (!cancelled) {
          setError(err?.message || 'Impossible de charger les enfants');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const children: Student[] = cacheUserId === userId && cacheChildren ? cacheChildren : [];
  const selected = children.find(c => c.id === selectedId) || children[0] || null;

  const select = useCallback((id: string) => {
    selectedId = id;
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      /* stockage indisponible : le choix reste en mémoire */
    }
    emit();
  }, []);

  return { children, selected, select, loading, error };
}
