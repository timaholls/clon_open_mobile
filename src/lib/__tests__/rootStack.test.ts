import { panGestureHandlerProps } from 'react-native-gesture-handler/src/handlers/PanGestureHandler';
import { swipeBack } from '../../components/RootStack.android';

const STACK = 'expo-router/build/react-navigation/stack/';

test('свайп назад: стопка берёт наши условия, и gesture-handler их знает', () => {
  expect(jest.requireActual(`${STACK}utils/gestureActivationCriteria`).gestureActivationCriteria).toBe(swipeBack);
  // Card зовёт функцию через модуль — иначе подмена не подействует
  const card = jest.requireActual('fs').readFileSync(`node_modules/${STACK}views/Stack/Card.js`, 'utf8');
  expect(card).toContain('gestureActivationCriteria_1.gestureActivationCriteria)(');
  for (const gestureDirection of ['horizontal', 'vertical'] as const) {
    expect(Object.keys(swipeBack({ gestureDirection })).filter((k) => !(panGestureHandlerProps as readonly string[]).includes(k))).toEqual([]);
  }
});
