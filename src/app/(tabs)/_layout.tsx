import { router, Tabs } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { GlassTabBar, type TabItem, type TabKey } from '@/components/GlassTabBar';
import { useChatsSelector } from '@/lib/chats';
import { useLowMotion } from '@/lib/motion';
import { useColors } from '@/lib/theme';

const HREF = { index: '/(tabs)', calls: '/(tabs)/calls', contacts: '/(tabs)/contacts', settings: '/(tabs)/settings' } as const;

export default function TabsLayout() {
  const c = useColors();
  const still = useLowMotion();
  // подписка на число, а не на весь список: вкладки не перерисовываются на каждое событие чатов
  const unread = useChatsSelector((s) => s.chats.reduce((n, ch) => n + (ch.is_muted ? 0 : ch.unread_count), 0));
  const [active, setActive] = useState<TabKey>('index');
  // навигатор вкладок (navigation любого их экрана): переход им — сразу, без разбора адреса роутером
  const nav = useRef<{ navigate: (name: TabKey) => void } | null>(null);
  const go = (k: TabKey) => {
    // линза переезжает в том же кадре, что палец отпустил; экран — следующим кадром: первое открытие
    // тяжёлой вкладки (контакты) не задерживает отклик панели, и нажатие не выглядит зависанием
    setActive(k);
    requestAnimationFrame(() => (nav.current ? nav.current.navigate(k) : router.navigate(HREF[k])));
  };

  const tabs: TabItem[] = [
    { key: 'index', label: 'Чаты', icon: 'chatbubbles', badge: unread ? (unread > 99 ? '99+' : String(unread)) : undefined },
    { key: 'calls', label: 'Звонки', icon: 'call' },
    { key: 'contacts', label: 'Контакты', icon: 'people' },
    { key: 'settings', label: 'Настройки', icon: 'settings' },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Tabs
          // своя панель ниже; стандартную не рисуем вовсе
          tabBar={() => null}
          // активная вкладка — по нажатию сразу, и из состояния навигатора (переход через router.navigate)
          screenListeners={({ navigation }) => {
            nav.current = navigation;
            return {
              state: (e) => {
                const s = (e.data as { state?: { index: number; routes: { name: string }[] } }).state;
                const name = s?.routes[s.index]?.name;
                if (name && name in HREF) setActive(name as TabKey);
              },
            };
          }}
          screenOptions={{
            headerShown: false,
            sceneStyle: { backgroundColor: c.bg },
            // экран чуть сдвигается в сторону выбранной вкладки — вслед за линзой панели
            animation: still ? 'none' : 'shift',
            transitionSpec: { animation: 'timing', config: { duration: 190 } },
          }}
        >
          <Tabs.Screen name="index" options={{ title: 'Чаты' }} />
          <Tabs.Screen name="calls" options={{ title: 'Звонки' }} />
          <Tabs.Screen name="contacts" options={{ title: 'Контакты' }} />
          <Tabs.Screen name="settings" options={{ title: 'Настройки' }} />
        </Tabs>
      <GlassTabBar tabs={tabs} active={active} onPress={go} />
    </View>
  );
}
