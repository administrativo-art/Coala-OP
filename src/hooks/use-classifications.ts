
"use client";

import { useDataConsumer } from '@/hooks/use-data-demand';
import { useContext } from 'react';
import { ClassificationsContext, type ClassificationsContextType } from '@/components/classifications-provider';

export const useClassifications = (): ClassificationsContextType => {
  const context = useContext(ClassificationsContext);
  if (context === undefined) {
    throw new Error('useClassifications must be used within a ClassificationsProvider');
  }
  useDataConsumer(context!.dataDemand);
  return context;
};

    