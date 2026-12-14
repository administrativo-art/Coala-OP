
"use client";

import { useContext, useMemo } from 'react';
import { AuthContext, type AuthContextType } from '@/components/auth-provider';
import { useDataConsumer } from '@/hooks/use-data-demand';

export const useAuth = (options: { directory?: boolean } = {}): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  useDataConsumer(context!.directoryDemand, options.directory === true);
  const users = options.directory ? context.readUsersDirectory() : context.users;
  const activeUsers = useMemo(() => users.filter((user) => user.isActive !== false), [users]);
  const terminatedUsers = useMemo(() => users.filter((user) => user.isActive === false), [users]);
  return useMemo(() => options.directory ? { ...context, users, activeUsers, terminatedUsers } : context,
    [options.directory, context, users, activeUsers, terminatedUsers]);
};

// useUser is deprecated, useAuth should be used instead
export const useUser = () => {
    const context = useAuth({ directory: true });
    if (context === undefined) {
        throw new Error('useUser must be used within an AuthProvider');
    }
    return {
        user: context.user,
        users: context.users,
        logout: context.logout,
        updateUser: context.updateUser,
    }
}
