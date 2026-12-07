import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  sendPasswordResetEmail,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleProvider, isFirebaseConfigured } from '../lib/firebase';

const GUEST_MODE_STORAGE_KEY = 'insightai_guest_mode';

const GUEST_USER_PROFILE: UserProfile = {
  id: 'usr_guest_demo_session',
  email: 'guest@insightai.demo',
  displayName: 'Demo / Guest User',
  avatarUrl: 'https://api.dicebear.com/7.x/initials/svg?seed=DemoGuest',
  role: 'Guest BI Analyst',
  company: 'InsightAI Demo Workspace',
};

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  role?: string;
  company?: string;
  lastOpenedProjectId?: string;
}

export interface WorkspaceProject {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  createdAt?: string;
}

interface AuthContextType {
  user: FirebaseUser | null;
  userProfile: UserProfile | null;
  projects: WorkspaceProject[];
  activeProjectId: string | null;
  activeProject: WorkspaceProject | null;
  isGuestMode: boolean;
  isLoading: boolean;
  authError: string | null;
  loginWithEmail: (email: string, pass: string) => Promise<void>;
  registerWithEmail: (email: string, pass: string, name: string) => Promise<void>;
  loginWithGoogle: () => Promise<boolean>;
  continueAsGuest: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  logoutUser: (onBeforeSave?: () => Promise<void>) => Promise<void>;
  switchProject: (projectId: string) => Promise<void>;
  createProject: (name: string, description?: string) => Promise<WorkspaceProject>;
  getIdToken: () => Promise<string | null>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function readGuestPreference(): boolean {
  try {
    return sessionStorage.getItem(GUEST_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeGuestPreference(enabled: boolean): void {
  try {
    if (enabled) {
      sessionStorage.setItem(GUEST_MODE_STORAGE_KEY, '1');
    } else {
      sessionStorage.removeItem(GUEST_MODE_STORAGE_KEY);
    }
  } catch {
    // ignore storage failures
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialGuest = !isFirebaseConfigured || readGuestPreference();
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(initialGuest ? GUEST_USER_PROFILE : null);
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [isGuestMode, setIsGuestMode] = useState<boolean>(initialGuest);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const guestModeRef = useRef<boolean>(initialGuest);
  const authSyncEpochRef = useRef<number>(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;

  const clearPendingRetry = () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  };

  const applyGuestState = () => {
    clearPendingRetry();
    authSyncEpochRef.current += 1;
    guestModeRef.current = true;
    writeGuestPreference(true);
    setUser(null);
    setUserProfile(GUEST_USER_PROFILE);
    setProjects([]);
    setActiveProjectId(null);
    setIsGuestMode(true);
    setAuthError(null);
  };

  const getIdToken = async (): Promise<string | null> => {
    if (!guestModeRef.current && user && isFirebaseConfigured && auth?.currentUser) {
      return await auth.currentUser.getIdToken();
    }
    return null;
  };

  // Sync authenticated Firebase user profile & projects with backend
  const syncWorkspaceUser = async (
    idToken: string | null | undefined,
    firebaseUser: FirebaseUser | null,
    epoch = authSyncEpochRef.current
  ) => {
    if (!firebaseUser || guestModeRef.current || epoch !== authSyncEpochRef.current) {
      setIsLoading(false);
      return;
    }

    // Authenticated Firebase user is never a guest, even while Render wakes up
    setIsGuestMode(false);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers['Authorization'] = `Bearer ${idToken}`;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);

      const res = await fetch('/api/workspace/sync-user', {
        method: 'POST',
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (guestModeRef.current || epoch !== authSyncEpochRef.current) return;

      if (res.ok) {
        const data = await res.json();
        if (guestModeRef.current || epoch !== authSyncEpochRef.current) return;
        setUserProfile(data.user || null);
        setProjects(data.projects || []);
        setActiveProjectId(data.user?.lastOpenedProjectId || data.projects?.[0]?.id || null);
        setIsGuestMode(false);
      }
    } catch (err: any) {
      if (guestModeRef.current || epoch !== authSyncEpochRef.current) return;
      console.warn('Workspace sync note (backend may be cold-starting):', err?.message || err);
      setUserProfile({
        id: firebaseUser.uid,
        email: firebaseUser.email || '',
        displayName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'User',
        avatarUrl: firebaseUser.photoURL || undefined,
      });
      setProjects([]);
      setActiveProjectId(null);
      setIsGuestMode(false);

      clearPendingRetry();
      retryTimerRef.current = setTimeout(() => {
        if (!guestModeRef.current && epoch === authSyncEpochRef.current) {
          syncWorkspaceUser(idToken, firebaseUser, epoch);
        }
      }, 8000);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      applyGuestState();
      setIsLoading(false);
      return;
    }

    getRedirectResult(auth)
      .then(async (cred) => {
        if (cred?.user && !guestModeRef.current) {
          writeGuestPreference(false);
          const epoch = ++authSyncEpochRef.current;
          const token = await cred.user.getIdToken();
          await syncWorkspaceUser(token, cred.user, epoch);
        }
      })
      .catch((err) => console.warn('Redirect result note:', err));

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      // If the user explicitly chose Guest Mode, ignore any cached Firebase session and sign out silently
      if (guestModeRef.current) {
        if (fbUser && auth) {
          try {
            await signOut(auth);
          } catch (e) {
            console.warn('Guest mode signOut cleanup note:', e);
          }
        }
        setUser(null);
        setUserProfile(GUEST_USER_PROFILE);
        setProjects([]);
        setActiveProjectId(null);
        setIsGuestMode(true);
        setIsLoading(false);
        return;
      }

      if (fbUser) {
        const epoch = ++authSyncEpochRef.current;
        setUser(fbUser);
        setIsGuestMode(false);
        setIsLoading(false);
        const token = await fbUser.getIdToken();
        await syncWorkspaceUser(token, fbUser, epoch);
      } else {
        clearPendingRetry();
        authSyncEpochRef.current += 1;
        setUser(null);
        setUserProfile(null);
        setProjects([]);
        setActiveProjectId(null);
        setIsGuestMode(false);
        setIsLoading(false);
      }
    });

    return () => {
      clearPendingRetry();
      unsubscribe();
    };
  }, []);

  const continueAsGuest = async () => {
    applyGuestState();
    if (auth?.currentUser) {
      try {
        await signOut(auth);
      } catch (err) {
        console.warn('Sign out while entering guest mode:', err);
      }
    }
  };

  const loginWithEmail = async (email: string, pass: string) => {
    setAuthError(null);
    clearPendingRetry();
    const wasGuest = guestModeRef.current;
    guestModeRef.current = false;
    writeGuestPreference(false);
    const epoch = ++authSyncEpochRef.current;
    try {
      if (!auth || !isFirebaseConfigured) {
        throw new Error('Firebase authentication is not configured. Check VITE_FIREBASE_* environment variables.');
      }
      const cred = await signInWithEmailAndPassword(auth, email, pass);
      setUser(cred.user);
      setIsGuestMode(false);
      const token = await cred.user.getIdToken();
      await syncWorkspaceUser(token, cred.user, epoch);
    } catch (err: any) {
      if (wasGuest && !auth?.currentUser) {
        applyGuestState();
      }
      setAuthError(err.message || 'Login failed.');
      throw err;
    }
  };

  const registerWithEmail = async (email: string, pass: string, name: string) => {
    setAuthError(null);
    clearPendingRetry();
    const wasGuest = guestModeRef.current;
    guestModeRef.current = false;
    writeGuestPreference(false);
    const epoch = ++authSyncEpochRef.current;
    try {
      if (!auth || !isFirebaseConfigured) {
        throw new Error('Firebase authentication is not configured. Check VITE_FIREBASE_* environment variables.');
      }
      const cred = await createUserWithEmailAndPassword(auth, email, pass);
      await updateProfile(cred.user, { displayName: name });
      setUser(cred.user);
      setIsGuestMode(false);
      const token = await cred.user.getIdToken(true);
      await syncWorkspaceUser(token, cred.user, epoch);
    } catch (err: any) {
      if (wasGuest && !auth?.currentUser) {
        applyGuestState();
      }
      setAuthError(err.message || 'Registration failed.');
      throw err;
    }
  };

  const loginWithGoogle = async (): Promise<boolean> => {
    setAuthError(null);
    clearPendingRetry();
    const wasGuest = guestModeRef.current;
    guestModeRef.current = false;
    writeGuestPreference(false);
    const epoch = ++authSyncEpochRef.current;
    try {
      if (!auth || !isFirebaseConfigured) {
        throw new Error('Firebase Google Sign-In is not configured. Check VITE_FIREBASE_* environment variables.');
      }
      // Clear any stale Firebase user before opening Google account chooser
      if (auth.currentUser) {
        await signOut(auth);
        setUser(null);
        setUserProfile(null);
      }
      try {
        const cred = await signInWithPopup(auth, googleProvider);
        setUser(cred.user);
        setIsGuestMode(false);
        const token = await cred.user.getIdToken();
        await syncWorkspaceUser(token, cred.user, epoch);
        return true;
      } catch (popupErr: any) {
        if (popupErr.code === 'auth/popup-blocked') {
          await signInWithRedirect(auth, googleProvider);
          return false;
        }
        if (
          popupErr.code === 'auth/popup-closed-by-user' ||
          popupErr.code === 'auth/cancelled-popup-request'
        ) {
          if (wasGuest && !auth?.currentUser) {
            applyGuestState();
          }
          return false;
        }
        throw popupErr;
      }
    } catch (err: any) {
      if (wasGuest && !auth?.currentUser) {
        applyGuestState();
      }
      if (err.code === 'auth/unauthorized-domain') {
        setAuthError('Domain unauthorized in Firebase. Please check Firebase Console -> Authentication -> Settings -> Authorized domains.');
      } else {
        setAuthError(err.message || 'Google sign-in failed.');
      }
      throw err;
    }
  };

  const resetPassword = async (email: string) => {
    if (auth) {
      await sendPasswordResetEmail(auth, email);
    }
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    if (!auth || !auth.currentUser) {
      throw new Error('No authenticated user session found.');
    }
    if (!auth.currentUser.email) {
      throw new Error('Current user has no associated email address.');
    }

    const cred = EmailAuthProvider.credential(auth.currentUser.email, currentPassword);
    await reauthenticateWithCredential(auth.currentUser, cred);
    await updatePassword(auth.currentUser, newPassword);
  };

  const logoutUser = async (onBeforeSave?: () => Promise<void>) => {
    if (onBeforeSave && user && !guestModeRef.current) {
      try { await onBeforeSave(); } catch (e) { console.warn('Pre-logout save note:', e); }
    }
    clearPendingRetry();
    authSyncEpochRef.current += 1;
    guestModeRef.current = false;
    writeGuestPreference(false);
    if (auth?.currentUser) {
      await signOut(auth);
    }
    setUser(null);
    setUserProfile(null);
    setProjects([]);
    setActiveProjectId(null);
    setIsGuestMode(false);
  };

  const switchProject = async (projectId: string) => {
    if (guestModeRef.current) return;
    setActiveProjectId(projectId);
    const token = await getIdToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    await fetch('/api/workspace/restore?projectId=' + projectId, { headers });
  };

  const createProject = async (name: string, description?: string): Promise<WorkspaceProject> => {
    const token = await getIdToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await fetch('/api/workspace/projects', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name, description }),
    });

    const data = await res.json();
    const newProj = data.project;
    setProjects((prev) => [newProj, ...prev]);
    setActiveProjectId(newProj.id);
    return newProj;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        userProfile,
        projects,
        activeProjectId,
        activeProject,
        isGuestMode,
        isLoading,
        authError,
        loginWithEmail,
        registerWithEmail,
        loginWithGoogle,
        continueAsGuest,
        resetPassword,
        changePassword,
        logoutUser,
        switchProject,
        createProject,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
