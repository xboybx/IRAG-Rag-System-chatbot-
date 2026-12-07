'use client';

import { useEffect, useRef } from 'react';
import { useAppDispatch, useAppSelector } from '@/Redux/hooks';
import { checkAuth } from '@/Redux/Features/UserSlice';
import { useRouter, usePathname } from 'next/navigation';
import AppLoader from './AppLoader';

export default function AuthWrapper({ children }: { children: React.ReactNode }) {
    const dispatch = useAppDispatch();
    const router = useRouter();
    const pathname = usePathname();
    const { isAuthenticated, isLoading, user, isCheckingAuth } = useAppSelector((state) => state.auth);

    const hasCheckedAuthRef = useRef(false);

    useEffect(() => {
        if (!hasCheckedAuthRef.current) {
            hasCheckedAuthRef.current = true;
            dispatch(checkAuth());
        }
    }, [dispatch]);

    useEffect(() => {
        if (!isCheckingAuth) {
            // Protected Routes
            // We want /chat to be accessible, but specific actions (like sending) to be protected.
            // So we REMOVE '/chat' from here.
            const protectedRoutes: string[] = ['/profile'];
            const isProtected = protectedRoutes.some(route => pathname?.startsWith(route));

            // Auth Routes (login/register) - Redirect if already logged in
            const authRoutes = ['/login', '/register'];
            const isAuthRoute = authRoutes.includes(pathname || '');

            if (isProtected && !isAuthenticated) {
                router.replace('/login');
            }

            if (isAuthRoute && isAuthenticated) {
                const redirectPath = typeof window !== 'undefined'
                    ? sessionStorage.getItem('irag_redirect_after_login')
                    : null;
                if (redirectPath) {
                    sessionStorage.removeItem('irag_redirect_after_login');
                    router.replace(redirectPath);
                } else {
                    router.replace('/chat');
                }
            }
        }
    }, [isCheckingAuth, isAuthenticated, pathname, router]);

    // Don't block public pages enabling faster LCP (Largest Contentful Paint)
    // The auth check will happen in background and update UI when ready
    const publicRoutes = ['/', '/login', '/register'];
    if (!publicRoutes.includes(pathname || '') && ((isCheckingAuth && !isAuthenticated) || (isLoading && !user))) {
        return <AppLoader />;
    }

    return <>{children}</>;
}
