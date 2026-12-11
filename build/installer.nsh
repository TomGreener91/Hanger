# Adds a "desktop shortcut" tick box to the wizard; electron-builder has no built-in option for it.
!ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh

  Var DesktopShortcutBox
  Var DesktopShortcutState

  # The functions live inside the macro because the wizard's UI macros aren't loaded until it expands
  !macro customPageAfterChangeDir
    Page custom DesktopShortcutPage DesktopShortcutPageLeave

    Function DesktopShortcutPage
      !insertmacro MUI_HEADER_TEXT "Shortcuts" "Choose which shortcuts to create."
      nsDialogs::Create 1018
      Pop $0
      ${NSD_CreateCheckbox} 0 0 100% 12u "Create a desktop shortcut"
      Pop $DesktopShortcutBox
      ${If} $DesktopShortcutState != ${BST_UNCHECKED}
        ${NSD_Check} $DesktopShortcutBox
      ${EndIf}
      nsDialogs::Show
    FunctionEnd

    Function DesktopShortcutPageLeave
      ${NSD_GetState} $DesktopShortcutBox $DesktopShortcutState
    FunctionEnd
  !macroend

  # Silent updates never show the page, so the state is empty and the shortcut is left as it is
  !macro customInstall
    ${If} $DesktopShortcutState == ${BST_UNCHECKED}
      Delete "$newDesktopLink"
    ${EndIf}
  !macroend
!endif

# Always per user: skips the "who is this for" page and never asks for admin rights
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
