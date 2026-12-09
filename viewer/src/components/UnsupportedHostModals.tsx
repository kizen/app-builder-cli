import { useEffect, type FC } from 'react';
import type { UnknownJSON } from '@kizenapps/engine';
import { useToast } from '../ToastContext.js';

interface UnsupportedHostModalsProps {
  showCreateRecordModal: boolean;
  showCreateRelatedRecordModal: boolean;
  showLogActivityModal: boolean;
  showScheduleActivityModal: boolean;
  handleCreateRecordComplete: (result: UnknownJSON) => void;
  handleCreateRelatedRecordComplete: (result: UnknownJSON) => void;
  handleLogActivityComplete: (result: UnknownJSON) => void;
  handleScheduleActivityComplete: (result: UnknownJSON) => void;
}

// The record and activity modals are Kizen's own UI, so the viewer can't show them. Each request
// resolves as canceled right away, so plugin code awaiting it keeps running.
export const UnsupportedHostModals: FC<UnsupportedHostModalsProps> = ({
  showCreateRecordModal,
  showCreateRelatedRecordModal,
  showLogActivityModal,
  showScheduleActivityModal,
  handleCreateRecordComplete,
  handleCreateRelatedRecordComplete,
  handleLogActivityComplete,
  handleScheduleActivityComplete,
}) => {
  const showToast = useToast();

  useEffect(() => {
    if (!showCreateRecordModal) {
      return;
    }

    showToast({
      message: 'openCreateRecordModal is not available in the viewer.',
      variant: 'alert',
    });
    handleCreateRecordComplete({ canceled: true, entity: null });
  }, [showCreateRecordModal, handleCreateRecordComplete, showToast]);

  useEffect(() => {
    if (!showCreateRelatedRecordModal) {
      return;
    }

    showToast({
      message: 'openCreateRelatedRecordModal is not available in the viewer.',
      variant: 'alert',
    });
    handleCreateRelatedRecordComplete({ canceled: true, entity: null });
  }, [showCreateRelatedRecordModal, handleCreateRelatedRecordComplete, showToast]);

  useEffect(() => {
    if (!showLogActivityModal) {
      return;
    }

    showToast({
      message: 'openLogActivityModal is not available in the viewer.',
      variant: 'alert',
    });
    handleLogActivityComplete({ canceled: true, activity: null });
  }, [showLogActivityModal, handleLogActivityComplete, showToast]);

  useEffect(() => {
    if (!showScheduleActivityModal) {
      return;
    }

    showToast({
      message: 'openScheduleActivityModal is not available in the viewer.',
      variant: 'alert',
    });
    handleScheduleActivityComplete({ canceled: true, scheduledActivity: null });
  }, [showScheduleActivityModal, handleScheduleActivityComplete, showToast]);

  return null;
};
