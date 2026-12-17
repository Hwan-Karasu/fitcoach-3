import { FIELD_DIAGNOSTICS, KEYBOARD_COMPARISON, keyboardDiagnostics } from "../../shared/diagnostics/KeyboardDiagnostics.ts";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ToastAndroid } from "react-native";
import { DefaultTheme, NavigationContainer, StackActions, createNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { KeyboardDiagnosticContainer, KeyboardDiagnosticPanel } from "../diagnostics/KeyboardDiagnosticContainer.tsx";
import { ClientExerciseScreen, TrainingSettingsScreen, runWithoutWorkoutExitPrompt, type TrainingPlansRepositoryPort } from "../../features/training/public.ts";
import { calendarEventTarget, resolveTimerTarget, timerTarget, type NotificationTarget } from "./notificationTarget.ts";
import { exerciseFocusAction } from "./exerciseFocusAction.ts";import { NotificationOpenHost } from "./NotificationOpenHost.tsx";
import { NotificationCenterScreen, NotificationSettingsScreen } from "../../features/notifications/public.ts";
import { NotificationsHost } from "./NotificationsHost.tsx";
import { SettingsPreview, ThemeCatalogPreview } from "../../features/settings/public.ts";
import { ClientRosterSettingsScreen } from "../../features/clients/public.ts";
import { AppointmentOutcomeDialog, CalendarUndoProvider, type GuestLinkRequest } from "../../features/calendar/public.ts";
import { ClientAccountingScreen } from "../../features/accounting/public.ts";
import { ClientMeasurementsScreen, latestPoint } from "../../features/measurements/public.ts";
import { sumNutrients } from "../../features/nutrition/public.ts";
import { QuestionnaireBuilderScreen } from "../../features/questionnaire/public.ts";
import { CustomExerciseEditorScreen, ExerciseDetailScreen, ExerciseLibraryScreen } from "../../features/exercises/public.ts";
import { useAppointmentOutcomeQueue } from "../bootstrap/useAppointmentOutcomeQueue.ts";
import { SettingsBinding } from "./SettingsBinding.tsx";
import { useQuestionnaireStructureCaption } from "../../read-models/useMoreCaptions.ts";
import { usePrototypeTheme } from "../../shared/ui/theme/PrototypeThemeProvider.tsx";
import { WorkspaceRoutePreview } from "../../shared/ui/prototype/WorkspaceRoutePreview.tsx";
import { ClientWorkspaceNavigator } from "./ClientWorkspaceNavigator.tsx";
import { ClientEditorRoute } from "./ClientEditorRoute.tsx";
import type { ApplicationServices } from "../composition/createServices.ts";
import { ClientListController } from "../../read-models/ClientListController.ts";
import { createRosterOverviewSource } from "../../read-models/rosterOverview.ts";
import { homeSummaryRules } from "../composition/homeSummaryRules.ts";
import type { RosterOverviewPort } from "../../features/clients/public.ts";
import { RootTabs } from "./RootTabs.tsx";
import { ClientsListNavigationProvider } from "./ClientsListShortcut.tsx";
import { clientsListAction } from "./clientsListAction.ts";
import { SqliteDiagnosticsScreen } from "./SqliteDiagnosticsScreen.tsx";
import { BottomPanelProvider, DatePickerHost, ScreenHeader } from "../../shared/ui/components/public.ts";
import { UnifiedBottomPanel } from "./UnifiedBottomPanel.tsx";
import { DataReadNotice } from "../../shared/ui/components/DataReadNotice.tsx";
import { BackupScreen } from "./BackupScreen.tsx";
import { TrainingTransferScreen } from "./TrainingTransferScreen.tsx";
import { TrainingTransferContext } from "./TrainingTransferContext.tsx";
import type { TrainingTransferPort } from "../../features/import/public.ts";
import { expoWorkbookFiles } from "../composition/workbookFiles.ts";
import { AutomaticBackupNotice } from "./AutomaticBackupSection.tsx";
import type { ManualBackupPort, RestoreActionsPort, AutomaticBackupPort } from "../../features/backup/public.ts";

type RootStackRoutes = {
  Excel: { clientId?: string } | undefined;
  Root: undefined;
  Notifications: undefined;
  NotificationSettings: undefined;
  Settings: undefined;
  Backup: undefined;
  ClientRosterSettings: undefined;
  TrainingSettings: undefined;
  QuestionnaireBuilder: undefined;
  ExerciseCatalog: undefined;
  ExerciseDetail: { exerciseId: string };
  /** X02: упражнение в контексте клиента — обзор, история, прогресс. */
  ClientExercise: { clientId: string; exerciseId: string };
  ExerciseEditor: { exerciseId?: string; name?: string } | undefined;
  Appearance: undefined;
  WorkspaceDev: undefined;
  /** `screen`/`params` — сразу открыть тренировку клиента (быстрый переход между дневниками, §48.83). */
  ClientWorkspace: { clientId: string; screen?: "Training";
    params?: { screen: "TrainingWorkout"; params: { programId: string; weekIndex: number; workoutId: string; closeOnBack?: boolean; focusExerciseId?: string } }
      | { screen: "TrainingIndex" } };
  ClientAccounting: { clientId: string };
  ClientMeasurements: { clientId: string };
  ClientEditorDev: { clientId?: string; guestLink?: GuestLinkRequest } | undefined;
  SqliteDev: undefined;
};

const Stack = createNativeStackNavigator<RootStackRoutes>();
const navigationRef = createNavigationContainerRef<RootStackRoutes>();
let exerciseFocusRequest = 0;

function openClientsList(): void {
  if (navigationRef.isReady()) navigationRef.dispatch(clientsListAction());
}

/**
 * Переход по нажатию на уведомление, строку центра или панель таймера. Календарь — вкладка корня; «Тренировки» клиента и его тренировка —
 * экран клиента. В уже открытой тренировке обновляется только запрос прокрутки к упражнению, без замены экрана.
 */
function openTarget(target: NotificationTarget): void {
  if (!navigationRef.isReady()) return;
  if (target.kind === "CALENDAR") { navigationRef.navigate("Root", { screen: "Calendar" } as never); return; }
  const top = navigationRef.getRootState()?.routes.at(-1);
  // Уже внутри экрана клиента — заменяем его, а не добавляем: цепочка переходов с таймера не превращается в историю «как в браузере».
  // Из другого места (например, Календаря) сначала открываем список клиентов, чтобы «назад» привело к нему, как при обычном заходе.
  const inClient = top?.name === "ClientWorkspace";
  if (!inClient) navigationRef.navigate("Root", { screen: "Clients" } as never);
  const open = inClient ? StackActions.replace : StackActions.push;
  // Замена экрана клиента удаляет и открытый в нём дневник тренировки: тренер при этом никуда не уходил, поэтому вопрос
  // «Завершить тренировку?» не задаётся (ввод дневник сохраняет сам, тренировка остаётся «в работе»).
  const dispatchOpen = (action: ReturnType<typeof open>) => runWithoutWorkoutExitPrompt(() => navigationRef.dispatch(action));
  if (target.kind === "CLIENT_TRAINING") {
    dispatchOpen(open("ClientWorkspace", { clientId: target.clientId, screen: "Training", params: { screen: "TrainingIndex" } }));
    return;
  }
  const current = navigationRef.getCurrentRoute() as { key: string; name: string; params?: { programId?: string; weekIndex?: number; workoutId?: string } } | undefined;
  const topParams = top?.params as { clientId?: string } | undefined;
  if (top?.name === "ClientWorkspace" && topParams?.clientId === target.clientId && current?.name === "TrainingWorkout"
    && current.params?.programId === target.programId && current.params.weekIndex === target.weekIndex && current.params.workoutId === target.plannedWorkoutId) {
    if (target.exerciseKey !== null) {
      const action = exerciseFocusAction(navigationRef.getRootState(), current.key, target.exerciseKey, ++exerciseFocusRequest);
      if (action !== null) navigationRef.dispatch(action);
    }
    return;
  }
  // Полный путь клиент → программы → программа → тренировка, как при обычном заходе: «назад» ведёт к списку тренировок (программе),
  // затем к программам клиента и дальше к списку клиентов.
  const cycle = target.mesocycleId == null ? {} : { mesocycleId: target.mesocycleId };
  dispatchOpen(open("ClientWorkspace", { clientId: target.clientId, screen: "Training", params: { state: { routes: [
    { name: "TrainingIndex" },
    { name: "TrainingProgram", params: { programId: target.programId, weekIndex: target.weekIndex, ...cycle } },
    { name: "TrainingWorkout", params: { programId: target.programId, weekIndex: target.weekIndex, workoutId: target.plannedWorkoutId, ...cycle,
      ...(target.exerciseKey === null ? {} : { focusExerciseId: target.exerciseKey }) } },
  ] } } } as never));
}

/**
 * Нажатие на таймер отдыха (REST-NAV-1): программа и тренировка проверяются в момент нажатия — один раз, не на тике. Удалённая тренировка —
 * сообщение без перехода; архивная программа — к программам клиента; иначе — в дневник с мезоциклом тренировки.
 */
async function openTimer(plans: TrainingPlansRepositoryPort, timer: Parameters<typeof timerTarget>[0]): Promise<void> {
  const target = timerTarget(timer);
  if (target.kind !== "WORKOUT") { openTarget(target); return; }
  let resolved: ReturnType<typeof resolveTimerTarget>;
  try {
    const [library, weeks] = await Promise.all([plans.getLibrary(target.clientId),
      plans.getWorkoutWeekNavigation(target.clientId, target.programId, target.plannedWorkoutId).catch(() => null)]);
    resolved = resolveTimerTarget(target, { active: library.active.some((card) => card.id === target.programId),
      archived: library.archived.some((card) => card.id === target.programId), workoutFound: weeks !== null, mesocycleId: weeks?.mesocycleId ?? null });
  } catch {
    // Проверить не удалось (чтение базы): прежний переход — дневник сам покажет, если тренировки нет.
    resolved = { open: target, notice: null };
  }
  if (resolved.notice !== null) ToastAndroid.show(resolved.notice, ToastAndroid.LONG);
  if (resolved.open !== null) openTarget(resolved.open);
}

const ShellKeyboardProvider = KEYBOARD_COMPARISON ? KeyboardProvider : Fragment;
const currentScreen = () => navigationRef.isReady() ? navigationRef.getCurrentRoute()?.name ?? null : null;

function ShellNavigator({ services, clientLists, rosterOverview, manualBackup, restoreActions, automaticBackup, initialBackup, trainingTransfer, onReady, launchVisible }: Readonly<{
  onReady?: () => void; launchVisible: boolean;
  trainingTransfer: TrainingTransferPort;
  services: ApplicationServices; clientLists: ClientListController; rosterOverview: RosterOverviewPort; manualBackup: ManualBackupPort; restoreActions: RestoreActionsPort; automaticBackup: AutomaticBackupPort; initialBackup: boolean;
}>) {
  const { palette } = usePrototypeTheme();
  const colors = palette.tokens;
  const developmentTools = services.developmentTools;
  const questionnaireStructureCaption = useQuestionnaireStructureCaption(services.questionnaire);
  const navigationTheme = useMemo(() => ({ ...DefaultTheme, dark: palette.tone === "dark", colors: {
    ...DefaultTheme.colors, primary: colors.accentInk, background: colors.canvas, card: colors.navigation,
    text: colors.textPrimary, border: colors.border, notification: colors.danger,
  } }), [colors, palette.tone]);
  return (
    <ClientsListNavigationProvider onOpen={openClientsList}>
    <NavigationContainer ref={navigationRef} theme={navigationTheme} onReady={onReady}
      onStateChange={FIELD_DIAGNOSTICS ? () => keyboardDiagnostics.record("screen", { name: currentScreen() }) : undefined}
      initialState={initialBackup ? { index: 1, routes: [{ name: "Root" }, { name: "Backup" }] } : undefined}>
      <KeyboardDiagnosticContainer style={{ flex: 1, backgroundColor: colors.canvas }}>
      <Stack.Navigator
        screenOptions={{
          // Единая шапка-карточка одной высоты (UI-OWN-035).
          header: ({ navigation, options, back }) => <ScreenHeader title={options.title}
            onBack={back !== undefined ? () => navigation.goBack() : undefined} />,
          contentStyle: { backgroundColor: colors.canvas },
          statusBarStyle: launchVisible || palette.tone === "dark" ? "light" : "dark",
          navigationBarColor: launchVisible ? "#00171C" : colors.navigation,
        }}
      >
        <Stack.Screen name="Root" options={{ headerShown: false }}>
          {({ navigation }) => (
            <RootTabs
              onOpenExerciseCatalog={() => navigation.navigate("ExerciseCatalog")}
              onOpenSettings={() => navigation.navigate("Settings")}
              onOpenAppearance={() => navigation.navigate("Appearance")}
              onOpenNotificationSettings={() => navigation.navigate("NotificationSettings")}
              onOpenNotifications={() => navigation.navigate("Notifications")}
              onOpenCreate={() => navigation.navigate("ClientEditorDev")}
                onOpenClient={(clientId) => navigation.navigate("ClientWorkspace", { clientId })}
              clients={services.clients}
              clientLists={clientLists}
              rosterOverview={rosterOverview}
              calendar={services.calendar}
              calendarParticipants={services.calendarParticipants}
              calendarCredit={services.accounting}
              onCreateClientFromGuest={(guestLink) => navigation.navigate("ClientEditorDev", { guestLink })}
            />
          )}
        </Stack.Screen>
        <Stack.Screen name="Notifications" options={{ title: "Центр уведомлений" }}>
          {({ navigation }) => <NotificationCenterScreen center={services.notifications} onOpenSettings={() => navigation.navigate("NotificationSettings")}
            onOpenEvent={(item) => openTarget(calendarEventTarget(item))} />}
        </Stack.Screen>
        <Stack.Screen name="NotificationSettings" options={{ title: "Настройки уведомлений" }}>
          {() => <NotificationSettingsScreen center={services.notifications} platform={services.notificationPlatform} onChanged={() => { services.notificationSync.run().catch(() => undefined); }} />}
        </Stack.Screen>
        <Stack.Screen name="Settings" options={{ title: "Настройки" }}>
          {({ navigation }) => (
            <SettingsPreview
              onOpenAppearance={() => navigation.navigate("Appearance")}
              onOpenNotificationSettings={() => navigation.navigate("NotificationSettings")}
              onOpenClientRosterSettings={() => navigation.navigate("ClientRosterSettings")}
              onOpenQuestionnaireBuilder={() => navigation.navigate("QuestionnaireBuilder")}
              onOpenTrainingSettings={() => navigation.navigate("TrainingSettings")}
              onOpenBackup={() => navigation.navigate("Backup")}
              questionnaireCaption={questionnaireStructureCaption}
            />
          )}
        </Stack.Screen>
        <Stack.Screen name="Backup" options={{ title: "Резервные копии" }}>
          {() => <BackupScreen backup={manualBackup} restore={restoreActions} automatic={automaticBackup} />}
        </Stack.Screen>
        <Stack.Screen name="Excel" options={{ title: "Excel", headerShown: false }}>
          {({ route, navigation }) => <TrainingTransferScreen clients={services.clients} plans={services.trainingPlans} execution={services.trainingExecution} exercises={services.exercises} transfer={trainingTransfer} files={expoWorkbookFiles} initialClientId={route.params?.clientId} onClose={() => navigation.goBack()} />}
        </Stack.Screen>
        <Stack.Screen name="TrainingSettings" options={{ title: "Тренировки" }}>
          {() => <TrainingSettingsScreen execution={services.trainingExecution} />}
        </Stack.Screen>
        <Stack.Screen name="ClientRosterSettings" options={{ title: "Список и карточки клиентов" }}>
          {() => <ClientRosterSettingsScreen repository={services.clients} />}
        </Stack.Screen>
        <Stack.Screen name="QuestionnaireBuilder" options={{ title: "Конструктор анкеты" }}>
          {() => <QuestionnaireBuilderScreen repository={services.questionnaire} />}
        </Stack.Screen>
        <Stack.Screen name="ExerciseCatalog" options={{ title: "Каталог упражнений" }}>
          {({ navigation }) => <ExerciseLibraryScreen repository={services.exercises}
            onOpen={(exerciseId) => navigation.navigate("ExerciseDetail", { exerciseId })}
            onCreate={(name) => navigation.navigate("ExerciseEditor", { name })} />}
        </Stack.Screen>
        <Stack.Screen name="ExerciseDetail" options={{ title: "Упражнение" }}>
          {({ navigation, route }) => <ExerciseDetailScreen exerciseId={route.params.exerciseId} repository={services.exercises}
            onEdit={(exerciseId) => navigation.navigate("ExerciseEditor", { exerciseId })}
            onArchived={() => navigation.goBack()} />}
        </Stack.Screen>
        <Stack.Screen name="ExerciseEditor" options={{ title: "Своё упражнение" }}>
          {({ navigation, route }) => <CustomExerciseEditorScreen exerciseId={route.params?.exerciseId}
            onCancel={() => navigation.goBack()}
            initialName={route.params?.name} repository={services.exercises}
            onSaved={(exerciseId) => route.params?.exerciseId !== undefined ? navigation.goBack()
              : navigation.replace("ExerciseDetail", { exerciseId })} />}
        </Stack.Screen>
        <Stack.Screen name="Appearance" options={{ headerShown: false }}>
          {({ navigation }) => <ThemeCatalogPreview onClose={() => navigation.goBack()} />}
        </Stack.Screen>
        {developmentTools ? <Stack.Screen name="WorkspaceDev" options={{ title: "Маршрут клиента · демо" }}>
          {() => <WorkspaceRoutePreview context="Маршрут без выбранного клиента" />}
        </Stack.Screen> : null}
        {/* Шапку клиента рисуют вкладки и стеки клиента (UI-OWN-035). */}
        <Stack.Screen name="ClientWorkspace" options={{ title: "Карточка клиента", headerShown: false }}>
          {({ navigation, route }) => <ClientWorkspaceNavigator
            clientId={route.params.clientId} repository={services.clients} questionnaire={services.questionnaire} health={services.health}
            accounting={services.accounting} measurements={services.measurements} nutrition={services.nutrition}
            trainingPlans={services.trainingPlans} trainingExecution={services.trainingExecution} trainingHistory={services.trainingHistory} clientBodyweight={services.clientBodyweight} restTimers={services.restTimers} activeWorkouts={services.activeWorkouts}
            onOpenWorkout={(slot, options) => navigation.push("ClientWorkspace", { clientId: slot.clientId, screen: "Training",
              params: { screen: "TrainingWorkout", params: { programId: slot.programId, weekIndex: slot.weekIndex,
                workoutId: slot.plannedWorkoutId, ...(options?.returnToCaller === true ? { closeOnBack: true } : {}) } } })}
            onOpenClientPrograms={(clientId) => navigation.replace("ClientWorkspace", { clientId, screen: "Training",
              params: { screen: "TrainingIndex" } })}
            exercises={services.exercises} exerciseLookup={services.exerciseLookup} mesocycleSave={services.mesocycleSave} planDelete={services.planDelete}
            onOpenEdit={(clientId) => navigation.navigate("ClientEditorDev", { clientId })}
            onOpenAccounting={(clientId) => navigation.navigate("ClientAccounting", { clientId })}
            onOpenMeasurements={(clientId) => navigation.navigate("ClientMeasurements", { clientId })}
            onClose={() => navigation.goBack()} onOpenClients={openClientsList}
            onOpenExercise={(clientId, exerciseId) => navigation.navigate("ClientExercise", { clientId, exerciseId })} />}
        </Stack.Screen>
        <Stack.Screen name="ClientExercise" options={{ title: "Упражнение" }}>
          {({ navigation, route }) => <ClientExerciseScreen clientId={route.params.clientId} exerciseId={route.params.exerciseId}
            history={services.trainingHistory} exercises={services.exerciseLookup}
            renderOverview={() => <ExerciseDetailScreen exerciseId={route.params.exerciseId} repository={services.exercises}
              onEdit={(exerciseId) => navigation.navigate("ExerciseEditor", { exerciseId })} onArchived={() => navigation.goBack()} />}
            onOpenWorkout={(target) => navigation.push("ClientWorkspace", { clientId: route.params.clientId, screen: "Training",
              params: { screen: "TrainingWorkout", params: { programId: target.programId, weekIndex: target.weekIndex,
                workoutId: target.plannedWorkoutId, closeOnBack: true } } })} />}
        </Stack.Screen>
        <Stack.Screen name="ClientAccounting" options={{ title: "Абонемент и оплата" }}>
          {({ route }) => <ClientAccountingScreen clientId={route.params.clientId}
            repository={services.accounting} listCreditSessionTypes={services.listCreditSessionTypes} />}
        </Stack.Screen>
        <Stack.Screen name="ClientMeasurements" options={{ title: "Замеры" }}>
          {({ route }) => <ClientMeasurementsScreen clientId={route.params.clientId} repository={services.measurements} />}
        </Stack.Screen>
        <Stack.Screen name="ClientEditorDev" options={{ headerShown: false, gestureEnabled: false }}>
          {({ navigation, route }) => <ClientEditorRoute
            clientId={route.params?.clientId} repository={services.clients} questionnaire={services.questionnaire} clientCard={services.clientCard} measurements={services.measurements} health={services.health}
            prefillName={route.params?.guestLink?.guestName}
            onCreated={async (client) => {
              const link = route.params?.guestLink;
              if (link === undefined) return;
              // The card is already saved; if the record changed meanwhile it stays a guest and can
              // be linked from the record with «Привязать к клиенту».
              await services.calendar.linkGuestToClient(link.appointmentId, null, client.id, link.includeSameName)
                .catch(() => undefined);
            }}
            onClose={() => navigation.goBack()} />}
        </Stack.Screen>
        {developmentTools ? <Stack.Screen name="SqliteDev" options={{ title: "SQLite · диагностика" }}>
          {() => <SqliteDiagnosticsScreen runProbe={developmentTools.runSqliteProbe} />}
        </Stack.Screen> : null}
      </Stack.Navigator>
      <UnifiedBottomPanel services={services} onOpen={(timer) => { void openTimer(services.trainingPlans, timer); }} />
      </KeyboardDiagnosticContainer>
      <KeyboardDiagnosticPanel currentScreen={currentScreen} />
    </NavigationContainer>
    </ClientsListNavigationProvider>
  );
}


/** Ended appointments without an outcome pop up over any screen (§48.35.3). */
function OutcomeQueueHost({ services }: Readonly<{ services: ApplicationServices }>) {
  const queue = useAppointmentOutcomeQueue(services.calendar, services.accounting);
  return <AppointmentOutcomeDialog items={queue.items} visible={queue.visible} onLater={queue.later}
    repository={services.calendar} participants={services.calendarParticipants} credit={services.accounting} />;
}

export function PrototypeShell({ services, workspaceId, manualBackup, restoreActions, automaticBackup, initialBackup, trainingTransfer, onReady, launchVisible = false }: Readonly<{
  onReady?: () => void; launchVisible?: boolean;
  trainingTransfer: TrainingTransferPort;
  services: ApplicationServices; workspaceId: string; manualBackup: ManualBackupPort; restoreActions: RestoreActionsPort; automaticBackup: AutomaticBackupPort; initialBackup: boolean;
}>) {
  const [clientLists] = useState(() => new ClientListController(services.clients, workspaceId));
  const [rosterOverview] = useState(() => createRosterOverviewSource({ rules: homeSummaryRules,
    calendar: services.calendar, accounting: services.accounting, questionnaire: services.questionnaire,
    measurements: services.measurements, diary: services.nutrition.diary, calc: services.nutrition.calc,
    history: services.trainingHistory, latestPoint, sumNutrients,
    onTrainingChange: (listener) => services.trainingExecution.subscribeCommittedChanges(() => listener()) }));
  const users = useRef(0);
  useEffect(() => {
    users.current += 1;
    // Fast Refresh/StrictMode run cleanup and setup back to back on the same instance; dispose only
    // when no setup follows, so children never subscribe to a disposed query.
    return () => {
      users.current -= 1;
      setTimeout(() => { if (users.current === 0) clientLists.dispose(); }, 0);
    };
  }, [clientLists]);
  return (
    <SafeAreaProvider>
      <ShellKeyboardProvider>
      <SettingsBinding settings={services.settings}>
        <DataReadNotice />
        <AutomaticBackupNotice backup={automaticBackup} onOpen={() => { if (navigationRef.isReady()) navigationRef.navigate("Backup"); }} />
        <BottomPanelProvider>
        <BottomSheetModalProvider>
        <CalendarUndoProvider repository={services.calendar}>
          <TrainingTransferContext.Provider value={trainingTransfer}><NotificationsHost enabled={!launchVisible} center={services.notifications} calendar={services.calendar} sync={services.notificationSync}>
            <ShellNavigator onReady={onReady} launchVisible={launchVisible} trainingTransfer={trainingTransfer} services={services} clientLists={clientLists} rosterOverview={rosterOverview} manualBackup={manualBackup} restoreActions={restoreActions} automaticBackup={automaticBackup} initialBackup={initialBackup} />
          </NotificationsHost></TrainingTransferContext.Provider>
          {/* Один лист выбора даты на всё приложение (UIX-FIT-10): запросы приходят из pickDate. */}
          <DatePickerHost />
          {!launchVisible && <OutcomeQueueHost services={services} />}
          {!launchVisible && <NotificationOpenHost navigationRef={navigationRef} onTarget={openTarget} />}
        </CalendarUndoProvider>
        </BottomSheetModalProvider>
        </BottomPanelProvider>
      </SettingsBinding>
      </ShellKeyboardProvider>
    </SafeAreaProvider>
  );
}
