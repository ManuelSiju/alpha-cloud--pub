import React from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ShieldAlert } from 'lucide-react-native';
import EmptyState from '../ui/EmptyState';
import { Screen, SubHeader } from '../ui/Layout';
import ActivityFeed from '../components/ActivityFeed';
import { useAuthStore } from '../store/authStore';
import type { MainStackParamList } from '../types/navigation';

type Props = NativeStackScreenProps<MainStackParamList, 'Activity'>;

export default function ActivityScreen({ navigation }: Props) {
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');
  return (
    <Screen>
      <SubHeader title="Activity Log" onBack={() => navigation.goBack()} />
      {isAdmin ? (
        <ActivityFeed admin />
      ) : (
        <EmptyState
          icon={ShieldAlert}
          title="Admins only"
          subtitle="Ask the family admin if you need the activity log."
        />
      )}
    </Screen>
  );
}
