
"use client";

import { useContext } from 'react';
import { ReturnRequestContext, type ReturnRequestContextType } from '@/components/return-request-provider';
import { useDataConsumer } from '@/hooks/use-data-demand';

export const useReturnRequests = (options: { mode?: 'list' | 'notifications' | 'mutations' } = {}): ReturnRequestContextType => {
  const context = useContext(ReturnRequestContext);
  if (context === undefined) {
    throw new Error('useReturnRequests must be used within a ReturnsProvider');
  }
  useDataConsumer(context!.dataDemand, !options.mode || options.mode === 'list');
  useDataConsumer(context!.notificationsDemand, options.mode === 'notifications');
  return options.mode === 'notifications'
    ? { ...context, requests: context.notificationRequests, loading: context.notificationLoading }
    : context;
};
