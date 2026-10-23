import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { View } from 'react-native';
import type { IconName } from '@/components/ui';
import { useChatsSelector } from '@/lib/chats';
import { useColors } from '@/lib/theme';

export default function TabsLayout() {
  const c = useColors();
  // подписка на число, а не на весь список: вкладки не перерисовываются на каждое событие чатов
  const unread = useChatsSelector((s) => s.chats.reduce((n, ch) => n + (ch.is_muted ? 0 : ch.unread_count), 0));

  const icon = (name: IconName) =>
    function TabIcon({ focused }: { focused: boolean }) {
      return (
        <View
          style={{
            width: 52,
            height: 30,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: focused ? c.surface2 : 'transparent',
          }}
        >
          <Ionicons name={focused ? name : (`${name}-outline` as IconName)} size={22} color={focused ? c.accent : c.textMuted} />
        </View>
      );
    };

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // без анимации: с 'shift' (RN Animated) на новой архитектуре впервые открытая вкладка
        // оставалась пустой, пока её не переоткроешь
        tabBarActiveTintColor: c.text,
        tabBarInactiveTintColor: c.textMuted,
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Чаты',
          tabBarIcon: icon('chatbubbles'),
          tabBarBadge: unread ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarBadgeStyle: { backgroundColor: c.accentFill, color: c.onAccent, fontSize: 10 },
        }}
      />
      <Tabs.Screen name="calls" options={{ title: 'Звонки', tabBarIcon: icon('call') }} />
      <Tabs.Screen name="contacts" options={{ title: 'Контакты', tabBarIcon: icon('people') }} />
      <Tabs.Screen name="settings" options={{ title: 'Настройки', tabBarIcon: icon('settings') }} />
    </Tabs>
  );
}
