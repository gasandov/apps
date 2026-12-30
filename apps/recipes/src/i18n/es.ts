import type { RoundedSpace } from '@/lib/space-use';

/**
 * All user-facing text for the Recipes app (Mexican Spanish).
 * Components must read strings from here; never hard-code UI text.
 */
export const es = {
  appName: 'Recetas',
  navigation: {
    back: 'Regresar',
  },
  loading: 'Cargando…',
  /** When the app or a screen can't open, on web. */
  loadError: {
    appTitle: 'No se pudo abrir la app',
    screenTitle: 'No se pudo abrir esta pantalla',
    message:
      'Puede que no tengas conexión o que haya una versión nueva. Tus recetas guardadas no se borran.',
    offline:
      'No tienes conexión a internet. Cuando vuelva, aquí podrás cargarla de nuevo. Tus recetas guardadas no se borran.',
    reload: 'Volver a cargar',
    /** For a browser that doesn't run the app at all. */
    noScript: 'Para usar Recetas, activa JavaScript en tu navegador.',
  },
  /** For an address that the app doesn't have. */
  notFound: {
    title: 'Página no encontrada',
    message: 'Esta dirección no existe en la app. Tus recetas siguen guardadas.',
    goToRecipes: 'Ir a mis recetas',
  },
  backup: {
    /** Name of the backup file. `date` is "2026-12-27" and `hour` is "1432". */
    fileName: (date: string, hour: string) => `recetas-${date}-${hour}.zip`,
    /** In the storage card. */
    intro:
      'Guarda una copia en un archivo para recuperar tus recetas, fotos y menús si pierdes este dispositivo o cambias a otro.',
    notIncluded: 'La copia no incluye las conversaciones con CHEF ni tus ajustes.',
    save: 'Guardar una copia',
    restore: 'Restaurar una copia',
    unreadableStorage:
      'Ahora no puedes guardar ni restaurar una copia, porque no pudimos leer tus datos guardados. Cierra la app y vuelve a abrirla. Lo que hayas agregado desde que la abriste se perderá.',
    /** Under `unreadableStorage`. Never suggest clearing the app's data: it may still be read. */
    restoreElsewhere: 'Si ya tienes una copia, puedes restaurarla en otro dispositivo o navegador.',
    refusedStorage:
      'Para restaurar una copia, este navegador debe permitir que la app guarde datos. Revisa si bloquea el almacenamiento o si estás en modo privado.',
    /** Only what is in the app now, which will be lost on closing it. */
    refusedSave:
      'Aquí tus recetas se perderán al cerrar la app. Guarda una copia para conservarlas.',
    close: 'Cerrar',
    cancel: 'Cancelar',
    done: 'Listo',
    percent: (percent: number) => `${percent} %`,
    making: 'Haciendo la copia…',
    made: {
      /** Once it was shared or downloaded. Nobody tells whether it was saved. */
      title: 'Revisa que tu copia se guardó',
      /** Until it has been shared or downloaded. */
      notSavedTitle: 'Falta guardar tu copia',
      /** Many recipes never had a photo, so it only says what happens if there is one elsewhere. */
      photosElsewhere: 'Si alguna foto está solo en otro dispositivo, no va en esta copia.',
      otherDevices:
        'Solo incluye las fotos que ya están en este dispositivo. Si acabas de agregar una en otro, espera a verla aquí y haz otra copia.',
      linkedPhotos: (count: number) =>
        count === 1
          ? 'Además, 1 foto es un enlace a un sitio web: no está en el archivo y depende de ese sitio.'
          : `Además, ${count} fotos son enlaces a sitios web: no están en el archivo y dependen de esos sitios.`,
      leaving: {
        title: '¿Cerrar sin guardar la copia?',
        message: 'Si cierras ahora, la copia se perderá y tendrás que hacer otra.',
        confirm: 'Cerrar sin guardar',
        back: 'Volver',
      },
      contents: (recipes: number, photos: number) =>
        `Tiene ${recipes === 1 ? '1 receta' : `${recipes} recetas`} y ${photos === 0 ? 'ninguna foto' : photos === 1 ? '1 foto' : `${photos} fotos`}.`,
      recentlyDeleted: (count: number) =>
        count === 1
          ? 'También guarda 1 receta de «Eliminadas recientemente».'
          : `También guarda ${count} recetas de «Eliminadas recientemente».`,
      browser: {
        notYet: 'Falta descargarla.',
        pending: 'Descargando…',
        shared: (fileName: string) =>
          `Busca «${fileName}» en tus descargas y pásalo a otro lugar seguro, como la nube o tu correo.`,
        failed: 'No pudimos descargarla. Inténtalo de nuevo.',
        action: 'Descargar',
        again: 'Descargar otra vez',
      },
      phone: {
        notYet:
          'Falta guardarla: elige un lugar fuera de este dispositivo, como la nube o tu correo.',
        pending: 'Abriendo…',
        shared: (fileName: string) =>
          `Busca «${fileName}» en el lugar que elegiste. Si cancelaste, guárdala otra vez.`,
        failed: 'No pudimos abrir las opciones para guardarla. Inténtalo de nuevo.',
        action: 'Guardar o enviar',
        again: 'Guardar otra vez',
      },
    },
    notMade: {
      title: 'No pudimos hacer la copia',
      failed: 'Quizá falta espacio. Libera un poco e inténtalo de nuevo. Tus recetas siguen aquí.',
      retry: 'Reintentar',
    },
    /** Its code is a file of its own, which on web needs a connection. */
    notLoaded:
      'No pudimos cargar lo necesario. Revisa tu conexión e inténtalo de nuevo. Si sigue igual, recarga la app.',
    /** The same when changes aren't being saved. Reloading would lose them, so never suggest it. */
    notLoadedUnsaved: {
      refused:
        'No pudimos cargar lo necesario. No cierres ni recargues la app: perderías tus recetas. Revisa tu conexión e inténtalo de nuevo. Si sigue igual, toma capturas de pantalla de tus recetas.',
      saveFailed:
        'No pudimos cargar lo necesario. No cierres ni recargues la app: perderías tus últimos cambios. Revisa tu conexión e inténtalo de nuevo. También puedes liberar espacio, cerrar esta ventana y tocar «Reintentar» en el aviso de abajo.',
    },
    choosing: {
      title: 'Restaurar una copia',
      message:
        'Elige el archivo de tu copia. Su nombre empieza con «recetas». Antes de cambiar algo, verás un resumen.',
      choose: 'Elegir archivo',
      chooseAnother: 'Elegir otro archivo',
      opening: 'Abriendo…',
    },
    /** Why a file can't be restored, and what to do. */
    fileProblems: {
      title: 'No pudimos usar ese archivo',
      notBackup:
        'No es una copia de Recetas. Busca uno que empiece con «recetas». Si otro programa lo cambió, usa el archivo original.',
      damaged:
        'El archivo está dañado o incompleto. Si otro programa lo cambió, usa el original. También puedes descargarlo otra vez de donde lo guardaste o elegir otra copia.',
      newerVersion:
        'Esta copia se hizo con una versión más nueva de la app. Actualiza la app e inténtalo de nuevo.',
      tooBig: 'El archivo es demasiado grande para ser una copia de Recetas. Elige otro.',
      notOpened:
        'No pudimos abrirlo. Si está en la nube, descárgalo primero. Si falta espacio, libera un poco e inténtalo de nuevo.',
    },
    /** `newerVersion` when changes aren't being saved: updating the app would lose them. */
    newerVersionUnsaved:
      'Esta copia se hizo con una versión más nueva de la app. Antes de actualizarla, libera espacio, cierra esta ventana y toca «Reintentar» en el aviso de abajo. Si no, perderías tus últimos cambios.',
    reading: 'Revisando la copia…',
    summary: {
      title: '¿Restaurar esta copia?',
      madeOn: (day: string, year: number) => `Copia del ${day} de ${year}.`,
      nothingDeleted: 'No se eliminará ninguna receta.',
      synced: 'El cambio llegará a todos tus dispositivos sincronizados.',
      /** On a device that isn't connected: what it restores may be deleted when it joins. */
      joinFirst: {
        title: '¿Tienes recetas en otro dispositivo?',
        message:
          'Si sincronizas con un código, conecta primero este dispositivo y restaura la copia después. Al revés, podrían eliminarse recetas que recuperes ahora.',
      },
      isCut: 'El archivo está incompleto, así que pueden faltar fotos.',
      confirm: 'Restaurar',
      nothingTitle: 'No hay nada que restaurar',
      nothing: 'Restaurar esta copia no cambiaría nada en este dispositivo.',
      empty: 'Esta copia no tiene recetas que podamos leer. Prueba con otra.',
      failedTitle: 'No se restauró la copia',
      failed: 'No cambió ninguna receta. Quizá falta espacio: libera un poco e inténtalo de nuevo.',
      retry: 'Reintentar',
    },
    restoring: 'Restaurando la copia…',
    keepOpen: 'Mantén la app abierta hasta que termine.',
    restored: {
      title: 'Copia restaurada',
      joinLater:
        'Si después conectas este dispositivo con un código y te falta alguna receta, restaura la copia otra vez.',
      notSavedTitle: 'Falta guardar los cambios',
      notSaved:
        'Ya puedes ver las recetas de la copia, pero no pudimos guardarlas y se perderán si cierras la app. Libera espacio, cierra esta ventana y toca «Reintentar» en el aviso de abajo.',
    },
    /** For the summary and for the result, in the order in which they are shown. */
    counts: {
      new: (count: number) => (count === 1 ? '1 receta nueva' : `${count} recetas nuevas`),
      update: (count: number) =>
        count === 1
          ? '1 receta que en la copia es más reciente'
          : `${count} recetas que en la copia son más recientes`,
      repaired: (count: number) =>
        count === 1
          ? '1 receta que recupera ingredientes o pasos que le faltan'
          : `${count} recetas que recuperan ingredientes o pasos que les faltan`,
      comesBack: (count: number) =>
        count === 1
          ? '1 receta eliminada que se recupera'
          : `${count} recetas eliminadas que se recuperan`,
      photos: (count: number) => (count === 1 ? '1 foto nueva' : `${count} fotos nuevas`),
      weeks: (count: number) =>
        count === 1 ? 'Menú y lista de 1 semana' : `Menús y listas de ${count} semanas`,
      favorites: (count: number) =>
        count === 1 ? '1 receta marcada como favorita' : `${count} recetas marcadas como favoritas`,
      newerHere: (count: number) =>
        count === 1
          ? '1 receta se queda como está: aquí es más reciente'
          : `${count} recetas se quedan como están: aquí son más recientes`,
      // Not that they are equal: only the date and the number of lines were compared.
      same: (count: number) =>
        count === 1 ? '1 receta que ya tienes' : `${count} recetas que ya tienes`,
      deletedSample: (count: number) =>
        count === 1
          ? '1 receta de ejemplo que eliminaste no vuelve'
          : `${count} recetas de ejemplo que eliminaste no vuelven`,
      recentlyDeleted: (count: number) =>
        count === 1
          ? '1 receta queda en «Eliminadas recientemente»'
          : `${count} recetas quedan en «Eliminadas recientemente»`,
    },
    andMore: (names: string, count: number) => `${names} y ${count} más`,
    /** Each one may go on with ": «Mole», «Pozole» y 3 más". */
    problems: {
      recipe: (count: number) =>
        count === 1
          ? 'No pudimos leer 1 receta de la copia'
          : `No pudimos leer ${count} recetas de la copia`,
      photo: (count: number) =>
        count === 1 ? 'No pudimos recuperar 1 foto' : `No pudimos recuperar ${count} fotos`,
      /** Only when making one. With a connection, the next one offers to download them. */
      cloudPhoto: (count: number) =>
        count === 1
          ? 'Falta 1 foto que está solo en la nube. Para incluirla, conéctate a internet y haz otra copia'
          : `Faltan ${count} fotos que están solo en la nube. Para incluirlas, conéctate a internet y haz otra copia`,
      /** Of the devices that it synced with before. */
      leftPhoto: (count: number) =>
        count === 1
          ? 'Falta 1 foto que se quedó en tus otros dispositivos, porque este ya no se sincroniza con ellos'
          : `Faltan ${count} fotos que se quedaron en tus otros dispositivos, porque este ya no se sincroniza con ellos`,
      week: (count: number) =>
        count === 1
          ? 'No pudimos leer parte del menú de 1 semana'
          : `No pudimos leer parte del menú de ${count} semanas`,
      duplicate: (count: number) =>
        count === 1
          ? '1 receta está repetida en la copia, y usamos la más reciente'
          : `${count} recetas están repetidas en la copia, y usamos las más recientes`,
    },
    makingProblems: {
      recipe: (count: number) =>
        count === 1
          ? '1 receta está dañada y no se podrá recuperar de la copia'
          : `${count} recetas están dañadas y no se podrán recuperar de la copia`,
      photo: (count: number) =>
        count === 1 ? 'No pudimos incluir 1 foto' : `No pudimos incluir ${count} fotos`,
    },
  },
  /** The notice under every screen when changes aren't being saved on the device. */
  storage: {
    saveFailed: {
      title: 'No se guardaron tus últimos cambios',
      message:
        'Aún puedes verlos, pero se perderán si cierras o recargas la app. Mantenla abierta e inténtalo de nuevo.',
      retryFailed:
        'Lo intentamos otra vez y no se pudo. Mantén la app abierta y prueba más tarde: si la cierras o la recargas, esos cambios se perderán.',
      retry: 'Reintentar',
      retrying: 'Guardando…',
    },
    memoryOnly: {
      title: 'No pudimos leer tus datos guardados',
      message:
        'No los modificamos, pero lo que hagas ahora se perderá al cerrar o recargar la app. Ciérrala y vuelve a abrirla para intentar leerlos de nuevo.',
    },
    refused: {
      title: 'No podemos guardar en este dispositivo.',
      message:
        'Puedes usar la app, pero lo que hagas se perderá al cerrarla o recargarla. Revisa si tu navegador bloquea el almacenamiento o si estás en modo privado.',
    },
  },
  /** Before something after which this device can't get the full photos that it lacks. */
  missingPhotos: {
    title: (count: number) =>
      count === 1
        ? 'Falta descargar 1 foto en este dispositivo'
        : `Falta descargar ${count} fotos en este dispositivo`,
    coming: (count: number) =>
      count === 1 ? 'Descargando la última foto…' : `Descargando… Faltan ${count} fotos.`,
    loss: {
      backup: 'Lo que no descargues no irá en la copia.',
      leave: 'Lo que no descargues ya no se verá aquí en tamaño completo ni irá en tus copias.',
      delete:
        'Lo que no descargues se puede perder: tal vez no está completo en ningún otro dispositivo.',
    },
    download: 'Descargar las fotos',
    stuck: 'Ahora no podemos descargarlas. Revisa tu conexión o inténtalo más tarde.',
    done: 'Las fotos ya están en este dispositivo.',
  },
  deviceStorage: {
    section: 'Almacenamiento',
    browser: {
      where: 'Tus recetas, fotos y menús se guardan solo en este navegador.',
      // Safari does it after 7 days of using the browser without a visit.
      loss: 'Si borras los datos del navegador, también se borrarán. Algunos navegadores también las borran si pasas tiempo sin abrir la app.',
    },
    phone: {
      where: 'Tus recetas, fotos y menús se guardan solo en este dispositivo.',
      loss: 'Si desinstalas la app, también se borrarán.',
    },
    /** For devices that sync. Only what has already synced is in the cloud. */
    synced: {
      browser: {
        where:
          'Tus recetas, menús, lista del súper y fotos se guardan en este navegador. Todo eso está también en la nube, menos lo que falte por sincronizar.',
        loss: 'Si borras los datos del navegador, perderás las conversaciones con CHEF y lo que falte por sincronizar. Para recuperar lo demás necesitas tu código. Algunos navegadores también borran los datos si pasas tiempo sin abrir la app.',
        /** On a device that got in with Google. */
        lossWithoutCode:
          'Si borras los datos del navegador, perderás las conversaciones con CHEF y lo que falte por sincronizar. Para poder recuperar lo demás, genera un código en «Sincronizar entre dispositivos» y guárdalo. Algunos navegadores también borran los datos si pasas tiempo sin abrir la app.',
      },
      phone: {
        where:
          'Tus recetas, menús, lista del súper y fotos se guardan en este dispositivo. Todo eso está también en la nube, menos lo que falte por sincronizar.',
        loss: 'Si desinstalas la app, perderás las conversaciones con CHEF y lo que falte por sincronizar. Para recuperar lo demás guarda tu código.',
        lossWithoutCode:
          'Si desinstalas la app, perderás las conversaciones con CHEF y lo que falte por sincronizar. Para poder recuperar lo demás, genera un código en «Sincronizar entre dispositivos» y guárdalo.',
      },
    },
    used: ({ amount, unit }: RoundedSpace) =>
      amount === 0
        ? 'Espacio usado: menos de 1 MB'
        : `Espacio usado: aproximadamente ${amount} ${unit}`,
    lowSpace: {
      title: 'Queda poco espacio para tus recetas',
      message:
        'Si se acaba, no podremos guardar tus cambios. Para liberar espacio, quita fotos o elimina recetas que ya no uses. Las de «Eliminadas recientemente» siguen ocupando espacio hasta que las eliminas para siempre.',
    },
    firstRecipes: {
      browser: {
        title: 'Tus recetas se guardan solo en este navegador',
        message:
          'Si borras los datos del navegador, también se borrarán. Al tocar «Entendido», el navegador puede pedirte permiso para conservarlas.',
      },
      phone: {
        title: 'Tus recetas se guardan solo en este dispositivo',
        message: 'Si desinstalas la app, también se borrarán.',
      },
      /** For devices that sync. */
      synced: {
        browser: {
          title: 'Tus recetas también se guardan en este navegador',
          message:
            'Si borras sus datos, perderás lo que falte por sincronizar. Al tocar «Entendido», el navegador puede pedirte permiso para conservarlos.',
        },
        phone: {
          title: 'Tus recetas también se guardan en este dispositivo',
          message: 'Si desinstalas la app, perderás lo que falte por sincronizar.',
        },
      },
    },
    dismiss: 'Entendido',
  },
  tabs: {
    recipes: 'Recetas',
    menu: 'Menú',
    groceryList: 'Compras',
    settings: 'Ajustes',
  },
  recipes: {
    title: 'Recetas',
    count: (count: number) => (count === 1 ? '1 receta guardada' : `${count} recetas guardadas`),
    empty: (addLabel: string) =>
      `Aún no tienes recetas. Toca «${addLabel}» para agregar la primera.`,
    searchPlaceholder: 'Buscar en tu recetario',
    searchLabel: 'Buscar en tu recetario por nombre',
    noResults: (query: string) => `No hay recetas que coincidan con "${query}".`,
    minutes: (minutes: number) => `${minutes} min`,
    openRecipe: (title: string) => `Ver receta «${title}»`,
    openFavoriteRecipe: (title: string) => `Ver receta «${title}» (favorita)`,
    /** A card's screen-reader label: what it opens, then its details ("Mexicana · Postre · 45 min"). */
    cardLabel: (openLabel: string, details: string) =>
      details === '' ? openLabel : `${openLabel}. ${details}`,
    detailsSeparator: ' · ',
  },
  recipeFilters: {
    favorites: 'Favoritas',
    any: 'Cualquiera',
    cuisine: 'Tipo de cocina',
    course: 'Tipo de platillo',
    time: 'Tiempo',
    upToMinutes: (minutes: number) => (minutes === 60 ? 'Hasta 1 hora' : `Hasta ${minutes} min`),
    ingredient: 'Ingrediente',
    ingredientPlaceholder: 'Ej. jitomate',
    ingredientLabel: 'Filtrar por ingrediente',
    /** The button that shows or hides the filters, with how many are on. */
    toggle: (active: number) => (active === 0 ? 'Filtros' : `Filtros (${active})`),
    clear: 'Quitar filtros',
    resultsCount: (count: number, total: number) =>
      `${count} de ${total} ${total === 1 ? 'receta' : 'recetas'}`,
    noResults: 'No hay recetas con estos filtros.',
    noResultsWithSearch: 'No hay recetas con estos filtros y esta búsqueda.',
    noFavorites: (addLabel: string) =>
      `Aún no tienes recetas favoritas. Toca el corazón de una receta («${addLabel}»).`,
  },
  favorites: {
    add: 'Agregar a favoritas',
    remove: 'Quitar de favoritas',
    ofRecipe: (action: string, title: string) => `${action}: «${title}»`,
  },
  recipeDetail: {
    notFound: 'No encontramos esta receta. Es posible que se haya eliminado.',
    photo: (title: string) => `Foto de «${title}»`,
    /** In the place of a photo that another device picked, until it is on this one. */
    photoLoading: 'Descargando la foto…',
    /** Offline, not in the cloud yet, or after the limit of the day. It comes by itself. */
    photoLater: 'La foto aún no está en este dispositivo. Se descargará sola más tarde.',
    servings: 'Porciones',
    fewerServings: 'Menos porciones',
    moreServings: 'Más porciones',
    servingsValue: (servings: number) => `${servings} ${servings === 1 ? 'porción' : 'porciones'}`,
    ingredients: 'Ingredientes',
    steps: 'Preparación',
    notes: 'Notas y consejos',
    sourceUrl: 'Enlace de origen',
    ingredientWithUnit: (amount: string, name: string) => `${amount} de ${name}`,
    ingredientCount: (amount: string, name: string) => `${amount} ${name}`,
    stepNumber: (position: number) => `Paso ${position}`,
    ingredientNote: (note: string) => `(${note})`,
  },
  recipeForm: {
    newTitle: 'Nueva receta',
    editTitle: 'Editar receta',
    save: 'Guardar receta',
    cancel: 'Cancelar',
    details: 'Datos de la receta',
    title: 'Nombre',
    titlePlaceholder: 'Ej. Sopa de fideo',
    description: 'Descripción',
    notes: 'Notas y consejos',
    cuisine: 'Tipo de cocina',
    cuisinePlaceholder: 'Ej. Mexicana',
    course: 'Tipo de platillo',
    coursePlaceholder: 'Ej. Plato fuerte',
    baseServings: 'Porciones',
    baseServingsHint: 'Cuántas porciones rinde la receta con estas cantidades.',
    prepMinutes: 'Min. de preparación',
    cookMinutes: 'Min. de cocción',
    sourceUrl: 'Enlace de origen',
    ingredients: 'Ingredientes',
    quantity: 'Cantidad',
    quantityOf: (position: number) => `Cantidad del ingrediente ${position}`,
    unit: 'Unidad',
    unitOf: (position: number) => `Unidad del ingrediente ${position}`,
    ingredientNumber: (position: number) => `Ingrediente ${position}`,
    ingredientName: 'Ingrediente',
    ingredientNameOf: (position: number) => `Nombre del ingrediente ${position}`,
    note: 'Nota',
    noteOf: (position: number) => `Nota del ingrediente ${position}`,
    notePlaceholder: 'Ej. picado',
    toTaste: 'Al gusto',
    chooseUnit: 'Elige una unidad',
    toTasteSummary: (name: string) => `${name} (al gusto)`,
    addIngredient: 'Agregar ingrediente',
    removeIngredient: (position: number) => `Quitar ingrediente ${position}`,
    steps: 'Preparación',
    stepLabel: (position: number) => `Paso ${position}`,
    stepText: 'Qué hacer',
    stepTextOf: (position: number) => `Texto del paso ${position}`,
    addStep: 'Agregar paso',
    removeStep: (position: number) => `Quitar paso ${position}`,
    photo: 'Foto',
    photoPreview: 'Foto de la receta',
    takePhoto: 'Tomar foto',
    choosePhoto: 'Elegir foto',
    changePhoto: 'Cambiar foto',
    removePhoto: 'Quitar foto',
    cameraDenied:
      'Para tomar fotos, permite el acceso a la cámara en la configuración de tu dispositivo.',
    photoFailed: 'No se pudo cargar la foto. Intenta de nuevo.',
    saving: 'Guardando…',
    photoLate:
      'La foto que elegiste todavía no llega. Espera a que aparezca, o guarda otra vez para hacerlo sin ella.',
    photoSaveFailed: 'No se pudo guardar la foto. Intenta de nuevo o quítala.',
    saveFailed: 'No se pudo guardar la receta. Lo que escribiste sigue aquí; intenta de nuevo.',
    fixErrors: 'Revisa los campos marcados.',
    /** The recipe being edited was deleted in another tab. */
    deleted: {
      /** On this device or another, for good or not. */
      message:
        'Esta receta se eliminó. Puedes guardar lo que escribiste como una receta nueva. Quizá la original siga en «Eliminadas recientemente».',
      saveAsNew: 'Guardar como receta nueva',
    },
    leaveTitle: '¿Salir sin guardar?',
    leaveMessage: 'Se perderá lo que escribiste en esta receta.',
    leaveConfirm: 'Salir sin guardar',
    leaveCancel: 'Seguir editando',
    errors: {
      title: 'Escribe el nombre de la receta.',
      baseServings: 'Escribe un número entero de porciones, de 1 a 99.',
      minutes: 'Escribe un número entero de minutos o deja el campo vacío.',
      sourceUrl: 'El enlace debe empezar con http:// o https://.',
      ingredientUnit: 'Elige una unidad o «Al gusto».',
      ingredientName: 'Escribe el nombre del ingrediente.',
      ingredientQuantity: 'Escribe la cantidad (como 2, 1.5 o 1/2) o elige «Al gusto» en Unidad.',
    },
  },
  pager: {
    label: 'Páginas',
    previous: 'Anterior',
    next: 'Siguiente',
    position: (page: number, pageCount: number) => `Página ${page} de ${pageCount}`,
  },
  cookWith: {
    title: 'Cocinar con lo que tengo',
    open: 'Cocinar con lo que tengo',
    intro: 'Dime qué ingredientes tienes y te muestro tus recetas guardadas que puedes preparar.',
    inputLabel: 'Ingrediente que tienes',
    inputPlaceholder: 'Ej. huevo, jitomate',
    add: 'Agregar',
    removeLabel: (name: string) => `Quitar ${name}`,
    suggestionsLabel: 'Sugerencias de tus recetas',
    haveTitle: 'Tienes',
    staplesTitle: 'Siempre tengo',
    staplesHint: 'Estos ingredientes no cuentan al buscar recetas. Agrega o quita los que quieras.',
    staplesLabel: 'Ingrediente que siempre tienes',
    staplesPlaceholder: 'Ej. aceite, azúcar',
    removeStapleLabel: (name: string) => `Quitar ${name} de «Siempre tengo»`,
    noRecipes: 'Aún no tienes recetas guardadas. Agrega algunas para poder usar esta función.',
    pickSome: 'Agrega al menos un ingrediente para ver recetas.',
    noMatches: 'Ninguna de tus recetas usa esos ingredientes.',
    resultsCount: (count: number) => (count === 1 ? '1 receta' : `${count} recetas`),
    haveAll: 'Tienes todo',
    missing: (names: string) => `Te falta: ${names}`,
    openRecipe: (title: string) => `Ver receta «${title}»`,
    chefAsk: 'Pedir consejos a CHEF',
    chefAsking: 'CHEF está pensando…',
    chefTitle: 'Consejos de CHEF',
    chefHint: 'CHEF revisa tus mejores coincidencias. Usa 1 de tus consultas de hoy.',
    chefClose: 'Ocultar consejos',
  },
  importReview: {
    title: 'Revisa tu receta',
    intro: 'Esto es lo que encontramos. Corrige lo que haga falta antes de guardar.',
    missing: (fields: readonly string[]) =>
      `No encontramos: ${fields.join(', ')}. Complétalo antes de guardar.`,
    fields: {
      title: 'el nombre',
      servings: 'las porciones',
      ingredients: 'los ingredientes',
      steps: 'los pasos',
    },
    discard: 'Descartar',
  },
  /** The «Nueva receta» dialog: how to add a recipe. */
  addRecipe: {
    title: '¿Cómo quieres agregar tu receta?',
    close: 'Cerrar',
    choices: {
      import: {
        title: 'Importar',
        description: 'Enlace, texto, captura o video de una publicación',
      },
      dictate: { title: 'Dictar', description: 'Dila en voz alta' },
      write: { title: 'Escribir', description: 'Captura los datos tú' },
    },
    choiceLabel: (title: string, description: string) => `${title}. ${description}`,
    /** Before leaving something that would be lost. */
    leave: {
      importing: {
        title: '¿Detener la importación?',
        message:
          'Lo que escribiste se queda aquí por si quieres intentarlo de nuevo, pero es posible que ya se haya usado una de tus importaciones de hoy.',
        confirm: 'Detener',
      },
      recording: {
        title: '¿Descartar la grabación?',
        message: 'Se borrará lo que dictaste.',
        confirm: 'Descartar',
      },
      building: {
        title: '¿Descartar la receta?',
        message:
          'Todavía la estamos armando. Se perderá lo que dictaste y es posible que ya se haya usado una de tus importaciones de hoy.',
        confirm: 'Descartar',
      },
    },
    stay: 'Seguir',
  },
  importRecipe: {
    title: 'Importar receta',
    intro:
      'Comparte el texto de la publicación de Instagram o Facebook, una captura o un video guardado; el enlace es opcional. Armamos un borrador que podrás revisar antes de guardar.',
    linkLabel: 'Enlace de la publicación (opcional)',
    linkPlaceholder: 'https://www.instagram.com/…',
    sources: { link: 'Enlace', text: 'Texto', image: 'Captura', video: 'Video' },
    linkRequiredLabel: 'Enlace de la publicación',
    linkHint:
      'Pega el enlace de una publicación pública de Instagram o Facebook y buscamos la receta en la descripción, el audio del video y los primeros comentarios. Tarda unos segundos.',
    linkWorking: 'Buscando la receta… puede tardar unos segundos.',
    textLabel: 'Texto de la publicación',
    textPlaceholder: 'Pega aquí la descripción o los comentarios con la receta',
    captionLabel: 'Texto de la publicación (opcional)',
    captionPlaceholder: 'Si el video tiene descripción, pégala aquí',
    pick: { image: 'Elegir captura', video: 'Elegir video' },
    pickChange: 'Elegir otro',
    picked: (name: string) => `Archivo: ${name}`,
    pickFailed: 'No se pudo abrir el archivo. Inténtalo de nuevo.',
    limits: { image: 'JPG, PNG o WebP, hasta 5 MB.', video: 'MP4, MOV o WebM, hasta 25 MB.' },
    submit: 'Importar',
    manualEntry: 'Captura la receta manualmente',
    working: 'Leyendo la receta…',
    errors: {
      bad_link: 'Si escribes un enlace, que sea válido que empiece con http:// o https://.',
      offline: 'No hay conexión. Revisa tu internet e inténtalo de nuevo.',
      daily_limit: 'Ya usaste tus importaciones de hoy. Mañana podrás importar de nuevo.',
      bot_check: 'No pudimos comprobar que eres una persona. Inténtalo de nuevo.',
      no_match: 'No encontramos una receta en ese contenido.',
      unavailable: 'No se pudo leer la receta por ahora. Inténtalo más tarde.',
      invalid: 'No se pudo enviar el contenido. Revisa los datos e inténtalo de nuevo.',
      type: 'Ese tipo de archivo no se puede importar.',
      too_big: 'El archivo es demasiado grande.',
      nothing_found: 'No encontramos una receta en ese contenido.',
      paused:
        'La importación automática está en pausa por este mes. Puedes pegar el texto o capturar la receta manualmente.',
      post_not_found:
        'No encontramos esa publicación. Revisa que sea pública y que el enlace esté completo.',
      unsupported_link:
        'Por ahora solo podemos leer enlaces de publicaciones de Instagram y Facebook.',
    },
  },
  dictate: {
    title: 'Dictar receta',
    intro:
      'Cuéntanos la receta en voz alta: el nombre, los ingredientes y los pasos. Armamos un borrador que podrás revisar antes de guardar.',
    start: 'Empezar a dictar',
    stop: 'Terminar',
    stopHint: 'Escuchando… Toca para terminar',
    limit: 'Puedes dictar hasta 5 minutos.',
    working: 'Armando tu receta…',
    liveLabel: 'Lo que llevamos escuchado',
    timer: (seconds: number) =>
      `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
    review: {
      title: '¿Enviar esta grabación?',
      message: 'Escúchala antes de enviarla. Con ella armamos el borrador de tu receta.',
      play: 'Escuchar la grabación',
      pause: 'Pausar',
      length: (time: string) => `Duración: ${time}`,
      submit: 'Enviar',
      delete: 'Eliminar',
    },
    typeIt: 'Escribirla yo',
    deniedTitle: 'Necesitamos el micrófono',
    deniedBody:
      'Sin acceso al micrófono no podemos escuchar tu receta. Puedes permitirlo en los ajustes de tu dispositivo o escribirla tú.',
    errors: {
      'permission-denied': 'No tenemos permiso para usar el micrófono.',
      'cannot-start':
        'No pudimos empezar a dictar en este dispositivo. Puedes escribir la receta tú.',
      'transcription-failed': 'No pudimos entender el audio. Inténtalo de nuevo.',
      nothing_found: 'No escuchamos una receta. Inténtalo de nuevo o escríbela tú.',
      offline: 'No hay conexión. Revisa tu internet e inténtalo de nuevo.',
      daily_limit: 'Ya usaste tus importaciones de hoy. Mañana podrás dictar de nuevo.',
      bot_check: 'No pudimos comprobar que eres una persona. Inténtalo de nuevo.',
      no_match: 'No encontramos una receta en lo que dijiste.',
      unavailable: 'No se pudo armar la receta por ahora. Inténtalo más tarde.',
      invalid: 'No se pudo enviar el audio. Inténtalo de nuevo.',
    },
  },
  recipeActions: {
    add: 'Nueva receta',
    edit: 'Editar',
    editLabel: (title: string) => `Editar receta «${title}»`,
    delete: 'Eliminar',
    deleteLabel: (title: string) => `Eliminar receta «${title}»`,
    deleteTitle: '¿Eliminar esta receta?',
    deleteMessage: (title: string) =>
      `«${title}» ya no estará en tus recetas ni en tus menús. Podrás recuperarla durante 30 días en Ajustes, en «Eliminadas recientemente».`,
    deleteConfirm: 'Eliminar',
    deleteCancel: 'Cancelar',
  },
  deletedRecipes: {
    title: 'Eliminadas recientemente',
    hint: 'Guardamos 30 días las recetas que eliminas, por si cambias de opinión.',
    open: (count: number) => (count === 0 ? 'Ver eliminadas' : `Ver eliminadas (${count})`),
    /** At the end of the recipe list. */
    link: (count: number) => `Eliminadas recientemente (${count})`,
    intro:
      'Al recuperar una receta vuelve todo lo suyo, también su lugar en tus menús. Las guardamos unos 30 días; después pueden eliminarse para siempre.',
    space: 'Mientras están aquí, siguen ocupando espacio.',
    empty: 'No hay recetas eliminadas.',
    /** With 0 it stays for 30 days more, or longer on a device that doesn't sync. */
    daysLeft: (days: number) =>
      days === 0
        ? 'Ya pasaron los 30 días, pero sigue aquí: puedes recuperarla o eliminarla para siempre.'
        : days === 1
          ? 'Queda 1 día'
          : `Quedan ${days} días`,
    recover: 'Recuperar',
    recoverLabel: (name: string) => `Recuperar ${name}`,
    recovered: (name: string) => `${name} ya está otra vez en tus recetas.`,
    deleteForGood: 'Eliminar para siempre',
    deleteForGoodLabel: (name: string) => `Eliminar para siempre ${name}`,
    deleted: (name: string) => `${name} se eliminó para siempre.`,
    /** Someone recovered it on another device while the dialog was open. */
    notDeleted: (name: string) =>
      `${name} no se eliminó: alguien la recuperó y ya está otra vez en tus recetas.`,
    deleteFailed: (name: string) => `No pudimos eliminar ${name}. Inténtalo de nuevo.`,
    confirmTitle: '¿Eliminar para siempre?',
    confirmMessage: (name: string) =>
      `${name} se eliminará con todo lo suyo y ya no podrás recuperarla.`,
    confirmSynced: 'También se eliminará en tus otros dispositivos.',
    cancel: 'Cancelar',
  },
  /** The photos that a recipe had, of `/recipes/photos/[id]`. */
  previousPhotos: {
    title: 'Fotos anteriores',
    link: (count: number) => `Fotos anteriores (${count})`,
    intro:
      'Son las fotos que cambiaste o quitaste en esta receta. Las guardamos 30 días. Si recuperas una, la que tiene ahora la receta pasa a esta lista cuando ya esté en la nube.',
    offline: 'Podrás recuperarlas cuando este dispositivo se conecte.',
    empty: 'Esta receta no tiene fotos anteriores.',
    notHere: 'No pudimos descargar esta foto. Inténtalo más tarde.',
    photo: (position: number, title: string) => `Foto anterior ${position} de «${title}»`,
    recover: 'Recuperar',
    /** Before the device leaves its space. */
    lostBy: {
      leave:
        'Las fotos anteriores de tus recetas se quedarán en la nube: solo podrás recuperarlas desde otro dispositivo que siga conectado. Si quieres alguna aquí, recupérala antes.',
      move: 'Las fotos anteriores de tus recetas no pasarán. Si quieres alguna, recupérala antes.',
      delete:
        'También se eliminarán las fotos anteriores de tus recetas. Si quieres alguna, recupérala antes.',
    },
    recoverLabel: (position: number) => `Recuperar la foto anterior ${position}`,
  },
  menu: {
    title: 'Menú semanal',
    previousWeek: 'Semana anterior',
    nextWeek: 'Semana siguiente',
    thisWeek: 'Ir a esta semana',
    emptyWeek: (addLabel: string) =>
      `Aún no hay platillos en esta semana. Genera un menú o toca «${addLabel}» en cualquier día.`,
    pastWeek: 'Esta semana ya pasó. Puedes consultarla, pero no cambiarla.',
    pastWeekEmpty: 'Esta semana ya pasó y no tuvo platillos.',
    today: 'Hoy',
    weekDays: 'Días de la semana',
    goToDay: (day: string, isToday: boolean, planned: boolean) =>
      `Ir al ${day.toLowerCase()}${isToday ? ', hoy' : ''}${planned ? ', con platillos' : ', sin platillos'}`,
    noDishes: 'Sin platillos',
    addDish: 'Agregar platillo',
    addDishTo: (day: string) => `Agregar platillo para el ${day.toLowerCase()}`,
    dishDetails: (course: string, servings: string) => `${course} · ${servings}`,
    daysValue: (days: number) => `${days} ${days === 1 ? 'día' : 'días'}`,
    /** Details of a dish eaten over several days: the days it lasts on the day it is cooked, "Sobras" after. */
    dishSpan: (details: string, days: string) => `${details} · ${days}`,
    leftoverDetails: (details: string) => `Sobras · ${details}`,
    eatingOut: 'Comemos fuera',
    markEatingOut: 'Marcar «Comemos fuera»',
    markEatingOutLabel: (day: string, meal: string) =>
      `Marcar «Comemos fuera» el ${day.toLowerCase()}, ${meal.toLowerCase()}`,
    clearEatingOut: 'Quitar la marca',
    clearEatingOutLabel: (day: string, meal: string) =>
      `Quitar «Comemos fuera» el ${day.toLowerCase()}, ${meal.toLowerCase()}`,
    viewDishLabel: (title: string, details: string) => `Ver receta «${title}». ${details}`,
    editDishLabel: (title: string, details: string) => `Editar «${title}». ${details}`,
    meals: { breakfast: 'Desayuno', lunch: 'Comida', dinner: 'Cena' },
    generateGroup: 'Generar menú',
    generateWithChef: 'Generar con CHEF',
    generateRandom: 'Generar al azar',
    clear: 'Vaciar menú',
    /** `range` is the week's dates, "Del 21 al 27 de diciembre". */
    clearTitle: (range: string) => `¿Vaciar el menú ${range.toLowerCase()}?`,
    clearMessage:
      'Se quitarán todos los platillos y las marcas de «Comemos fuera» de esa semana. Tus recetas no se borran.',
    clearConfirm: 'Vaciar',
    cancel: 'Cancelar',
    courses: {
      starter: 'Entrada',
      soup: 'Sopa',
      main: 'Plato fuerte',
      side: 'Guarnición',
      dessert: 'Postre',
      drink: 'Bebida',
    },
  },
  dishForm: {
    addTitle: 'Agregar platillo',
    editTitle: 'Editar platillo',
    forDay: (day: string) => `Para el ${day.toLowerCase()}`,
    chooseRecipe: 'Elige una receta',
    searchPlaceholder: 'Buscar en tu recetario',
    searchLabel: 'Buscar receta para el menú',
    noRecipes: 'Aún no tienes recetas. Agrega una para poder planear tu menú.',
    newRecipe: 'Nueva receta',
    noResults: (query: string) => `No hay recetas que coincidan con «${query}».`,
    chooseRecipeLabel: (title: string) => `Elegir «${title}»`,
    changeRecipe: 'Cambiar receta',
    course: 'Tipo de platillo',
    daysHint:
      'Lo cocinas el primer día marcado y lo comes los días seguidos; la lista de compras alcanza para todos.',
    day: 'Días',
    repeated: (title: string) => `«${title}» ya está en ese día y tiempo de comida.`,
    meal: 'Tiempo de comida',
    add: 'Agregar al menú',
    addFailed: 'No se pudo agregar el platillo. Intenta de nuevo.',
    changeFailed: 'No se pudo guardar el cambio. Intenta de nuevo.',
    save: 'Guardar',
    cancel: 'Cancelar',
    remove: 'Quitar del menú',
    viewRecipe: 'Ver receta',
    viewRecipeLabel: (title: string, servings: string) => `Ver receta «${title}» para ${servings}`,
    notFound: 'Este platillo ya no está en el menú.',
    goToMenu: 'Ir al menú',
    removeTitle: '¿Quitar este platillo?',
    removeMessage: (title: string) => `Se quitará «${title}» del menú de esta semana.`,
    removeConfirm: 'Quitar',
  },
  week: {
    days: ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'],
    shortDays: ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'],
    months: [
      'enero',
      'febrero',
      'marzo',
      'abril',
      'mayo',
      'junio',
      'julio',
      'agosto',
      'septiembre',
      'octubre',
      'noviembre',
      'diciembre',
    ],
    dayDate: (day: string, date: number, month: string) => `${day} ${date} de ${month}`,
    dayMonth: (date: number, month: string) => `${date} de ${month}`,
    shortDayDate: (day: string, date: number) => `${day} ${date}`,
    range: (first: string, last: string, year: number | null) =>
      year === null ? `Del ${first} al ${last}` : `Del ${first} al ${last} de ${year}`,
  },
  groceryList: {
    title: 'Lista de compras',
    empty: 'Tu lista se arma sola con los platillos del menú de la semana.',
    remaining: (count: number) =>
      count === 1 ? 'Te falta 1 artículo' : `Te faltan ${count} artículos`,
    allBought: 'Ya tienes todo lo de la semana.',
    addLabel: 'Agregar a la lista',
    addPlaceholder: 'Ej. servilletas',
    add: 'Agregar',
    removeExtra: (name: string) => `Quitar «${name}» de la lista`,
    clearTicked: (count: number) => `Limpiar marcados (${count})`,
    clearTitle: '¿Limpiar lo marcado?',
    clearMessage: 'Lo marcado sale de la lista. Puedes verlo en «Ver comprados».',
    clearConfirm: 'Limpiar',
    clearCancel: 'Cancelar',
    showBought: (count: number) => `Ver comprados (${count})`,
    hideBought: 'Ocultar comprados',
    bought: 'Comprados',
    sections: {
      produce: 'Frutas y verduras',
      meat: 'Carnes y pescados',
      dairy: 'Lácteos y huevo',
      bakery: 'Panadería y tortillas',
      pantry: 'Abarrotes',
      spices: 'Especias y condimentos',
      frozen: 'Congelados',
      drinks: 'Bebidas',
      other: 'Otros',
    },
  },
  settings: {
    title: 'Ajustes',
    menuSection: 'Menú semanal',
    menuHint: 'La comida siempre aparece. Activa el desayuno o la cena si también los planeas.',
    showBreakfast: 'Planear desayuno',
    showDinner: 'Planear cena',
    appearanceSection: 'Apariencia',
    appearanceHint: '«Sistema» usa el modo claro u oscuro de tu dispositivo.',
    colorSchemeLabel: 'Tema',
    colorSchemes: {
      system: 'Sistema',
      light: 'Claro',
      dark: 'Oscuro',
    },
    chefSection: 'CHEF',
    chefHint: 'CHEF arma tu menú con tus recetas guardadas. Tiene un límite de consultas por día.',
    chefLoading: 'Consultando…',
    chefRemaining: (remaining: number, limit: number) =>
      remaining === 1
        ? `Te queda 1 consulta de ${limit} hoy.`
        : `Te quedan ${remaining} consultas de ${limit} hoy.`,
    chefRetry: 'Volver a consultar',
  },
  /** The Ajustes card that connects this device to the others with a code (decision 0024). */
  sync: {
    section: 'Sincronizar entre dispositivos',
    intro:
      'Ten las mismas recetas, fotos, menús y lista del súper en todos tus dispositivos. No necesitas una cuenta, solo un código. Se guarda una copia en la nube.',
    /** Instead of `intro`, where people can get in with Google. */
    introWithGoogle:
      'Ten las mismas recetas, fotos, menús y lista del súper en todos tus dispositivos. Puedes usar tu cuenta de Google o un código. Se guarda una copia en la nube.',
    staysHere:
      'Las fotos se sincronizan después de las recetas, también con datos móviles. Si cambias o quitas una, puedes recuperarla desde su receta durante 30 días. Las conversaciones con CHEF se quedan en cada dispositivo.',
    /** Once for each space, when its photos or those of everyone reach their limit. */
    photosFull: {
      title: 'Las fotos nuevas se quedan en este dispositivo',
      message:
        'Ya no caben más fotos en la nube, así que tus otros dispositivos no las verán. Tus recetas se siguen sincronizando y no se borró ninguna foto.',
    },
    /** In Ajustes, when they take more than a moment. */
    photosLeft: (count: number) =>
      count === 1
        ? 'Falta 1 foto por subir. Por ahora está solo en este dispositivo.'
        : `Faltan ${count} fotos por subir. Por ahora están solo en este dispositivo.`,
    photosDoNotFit: (count: number) =>
      count === 1
        ? '1 foto no cabe en la nube y está solo en este dispositivo. Guarda una copia para no perderla.'
        : `${count} fotos no caben en la nube y están solo en este dispositivo. Guarda una copia para no perderlas.`,
    create: 'Crear un código',
    join: 'Tengo un código',
    continueWithGoogle: 'Continuar con Google',
    /** On a device that was removed, next to why. */
    removedWithGoogle:
      'Si una cuenta de Google abre tus recetas, también puedes desconectar este dispositivo y volver a unirlo con ella.',
    left: 'Este dispositivo se desconectó. Sus recetas no se borraron.',
    deleted:
      'Se eliminaron tus datos de la nube. Las recetas y fotos de este dispositivo siguen aquí.',
    /** Why a device can't join while it can't keep anything. */
    cannotStart: {
      memoryOnly:
        'Ahora no puedes sincronizar, porque no pudimos leer tus datos guardados. Cierra la app y vuelve a abrirla.',
      refused: {
        browser: 'Para sincronizar, este navegador debe permitir que la app guarde datos.',
        phone: 'Para sincronizar, este dispositivo debe permitir que la app guarde datos.',
      },
    },
    close: 'Cerrar',
    cancel: 'Cancelar',
    done: 'Listo',
    codeLabel: 'Código de sincronización',
    copy: 'Copiar código',
    copied: 'Código copiado',
    copyFailed: 'No pudimos copiarlo. Selecciónalo y cópialo tú.',
    anyoneWithCode: 'Quien tenga este código puede ver y cambiar tus recetas.',
    keepCode:
      'Guárdalo en un lugar seguro. Si lo pierdes y no te queda ningún dispositivo conectado, no podrás recuperar tus recetas de la nube.',
    qr: {
      /** Read aloud instead of the picture. */
      label: 'Código QR para unir otro dispositivo con su cámara',
      hint: 'Escanéalo con la cámara de tu otro dispositivo para abrir la versión web, que tiene sus propias recetas. Si usas la app instalada, pega o escribe el código en ella.',
      notLoaded: 'No pudimos mostrar el código QR. Copia o escribe el código.',
    },
    createDialog: {
      title: 'Crear un código',
      intro:
        'Subiremos una copia de tus recetas, fotos, menús y lista del súper a la nube. Con el código conectarás tus otros dispositivos.',
      confirm: 'Crear código',
      pending: 'Creando…',
      doneTitle: 'Este es tu código',
      howToUse: 'En tu otro dispositivo, abre Ajustes, toca «Tengo un código» y escríbelo.',
      notSaved:
        'Este dispositivo no pudo guardar el código, así que todavía no está conectado. Cópialo ahora, porque no podremos mostrarlo otra vez. Después libera espacio y toca «Tengo un código».',
    },
    joinDialog: {
      title: 'Escribe tu código',
      combine:
        'Se juntarán las recetas, las fotos, los menús y la lista del súper de este dispositivo con los de tus otros dispositivos. Después, lo que cambies o elimines en uno cambiará en todos.',
      // «Es posible»: a sample recipe deleted here comes back instead (decision 0024).
      deletedBefore:
        'Si una receta estaba también en esos dispositivos y la eliminaste en ellos, se eliminará aquí. Si la eliminaste aquí, es posible que se elimine en ellos. Las que creaste aquí y no has sincronizado se conservarán.',
      onlyYours:
        'Usa solo un código tuyo o de alguien de confianza: quien lo tenga podrá ver y cambiar tus recetas.',
      /** When a link filled in the code: someone else may have sent it. */
      fromLink: {
        title: '¿Unir este dispositivo?',
        onlyYours:
          'Usa este enlace solo si es tuyo o de alguien de confianza: quien tenga el código podrá ver y cambiar tus recetas.',
      },
      field: 'Código',
      hint: 'Son 28 letras y números. Puedes pegarlo con o sin guiones.',
      confirm: 'Unir este dispositivo',
      pending: 'Uniendo…',
      notSaved:
        'El código es correcto, pero este dispositivo no pudo guardarlo, así que no quedó conectado. Libera espacio e inténtalo de nuevo.',
    },
    googleDialog: {
      title: 'Continuar con Google',
      intro:
        'Si tu cuenta ya tiene recetas en la nube, se juntarán con las de este dispositivo, igual que los menús y la lista del súper. Después, lo que cambies o elimines en un dispositivo cambiará en todos. Si no tiene, te preguntaremos antes de guardar las de aquí.',
      /** As `joinDialog.deletedBefore`. */
      deletedBefore:
        'Si una receta estaba también en tu cuenta y la eliminaste allí, se eliminará aquí. Si la eliminaste aquí, es posible que se elimine allí. Las que creaste aquí y no has sincronizado se conservarán.',
      whoEnters:
        'Quien pueda entrar a esa cuenta de Google podrá ver y cambiar tus recetas. Usa solo la tuya o la de alguien de confianza.',
      privacy:
        'De tu cuenta solo guardamos el número que Google le da. No guardamos tu nombre ni tu correo.',
      /** Instead of `intro`, on a device that is in a space. */
      introOfMember:
        'Tu cuenta abrirá las recetas de este dispositivo, y podrás entrar con ella en los demás. Tu código seguirá funcionando. Si la cuenta ya tiene otras recetas en la nube, te preguntaremos antes de cambiar nada.',
      leaving: 'Abriendo Google…',
      entering: 'Entrando…',
      enteringDetail: 'Estamos uniendo este dispositivo a las recetas de tu cuenta.',
      asking: {
        title: 'Esta cuenta no tiene recetas',
        question:
          '¿Quieres guardar en ella una copia de las recetas, los menús y la lista del súper de este dispositivo?',
        /** Google may have been taken away from the space, by the person or another device. */
        expected:
          'Si esperabas encontrar tus recetas, tal vez usaste otra cuenta, o esta se quitó al generar un código nuevo. En ese caso no guardes nada aquí: usa el código actual, que puedes ver en un dispositivo conectado.',
        otherAccount: 'Usar otra cuenta',
        confirm: 'Guardar mis recetas',
        pending: 'Guardando…',
      },
      linking: 'Conectando tu cuenta…',
      linkingDetail: 'Estamos conectando tu cuenta a las recetas de este dispositivo.',
      moving: 'Cambiando…',
      movingDetail: 'Estamos cambiando este dispositivo a las recetas de tu cuenta.',
      askingMove: {
        title: 'Esa cuenta ya tiene otras recetas',
        question:
          '¿Quieres cambiar este dispositivo a las recetas de esa cuenta? Las de aquí se juntarán con ellas, igual que los menús y la lista del súper.',
        /** Something of the old space may not be here, or the other way round. */
        behind:
          'Este dispositivo todavía no está al día. Mejor espera a que diga «Sincronizado»: lo que tus otros dispositivos subieron y aquí no ha llegado no se juntará, y lo que falta por subir no les llegará a ellos.',
        others:
          'Tus otros dispositivos seguirán con las recetas de antes, sin sincronizarse con este, hasta que también los cambies. Las recetas de antes no se borran de la nube.',
        /** Before all the rest, with the code below it. */
        saveCode: 'Antes de cambiar, guarda el código de tus recetas de ahora:',
        code: 'Si ningún dispositivo se queda con las recetas de antes, solo podrás volver a abrirlas o eliminarlas de la nube con ese código.',
        codeOrAccount:
          'Si ningún dispositivo se queda con las recetas de antes, solo podrás volver a abrirlas o eliminarlas de la nube con ese código o con la cuenta de Google que hoy las abre.',
        noCode:
          'Este dispositivo no tiene el código de tus recetas de ahora. Si ningún dispositivo se queda con ellas, tal vez no puedas volver a abrirlas ni eliminarlas de la nube. Si te importa, cancela y antes genera un código nuevo.',
        confirm: 'Cambiar a mi cuenta',
      },
      doneTitle: 'Tu cuenta ya abre tus recetas',
      linked: 'En tus otros dispositivos puedes entrar con la misma cuenta o con tu código.',
      lostCode:
        'No nos llegó el código de estas recetas, así que tal vez ningún dispositivo lo tiene. Puedes volver a ellas con tu cuenta. Si quieres tener también un código, toca «Generar código nuevo».',
      keepCode:
        'En tus otros dispositivos entra con la misma cuenta o con este código. Guárdalo en un lugar seguro: te sirve si un día no puedes entrar a tu cuenta.',
      notLeft:
        'Hay cambios que todavía no se guardan en este dispositivo, así que no abrimos Google. Libera espacio e inténtalo de nuevo.',
      problems: {
        cancelled: 'No entraste con Google, así que no cambió nada.',
        noAnswer: 'No terminaste de entrar con Google, así que no cambió nada.',
        failed: 'No pudimos entrar con Google. No cambió nada. Inténtalo de nuevo.',
        daily_limit:
          'Se alcanzó el límite de intentos con Google de hoy. No cambió nada. Inténtalo mañana o usa un código.',
        notOurs:
          'Esa respuesta de Google no era de esta pestaña, así que no la usamos. No cambió nada. Inténtalo de nuevo desde aquí.',
      },
    },
    /** On a device that is in a space, by what the server says of its Google account. */
    google: {
      none: 'También puedes conectar tu cuenta de Google, para entrar con ella a estas recetas.',
      this_device: 'Tu cuenta de Google abre estas recetas.',
      other_device:
        'Una cuenta de Google también abre estas recetas. Si es la tuya, entra con ella para que este dispositivo pueda volver aunque pierdas el código.',
      unlink: 'Quitar la cuenta de Google',
    },
    unlinkDialog: {
      title: '¿Quitar la cuenta de Google?',
      message:
        'La cuenta dejará de abrir estas recetas, y después solo se podrá entrar con el código. Los dispositivos conectados seguirán conectados. No se borra ninguna receta.',
      saveCode: 'Guarda antes tu código:',
      needsCode:
        'Este dispositivo no tiene un código que funcione. Sin la cuenta ni un código podrías perder tus recetas de la nube, así que antes genera uno y guárdalo.',
      confirm: 'Quitar la cuenta',
      pending: 'Quitando…',
    },
    /** While this device changes to the space of a Google account. */
    moving: {
      title: 'Este dispositivo está cambiando a las recetas de tu cuenta',
      detail:
        'Cuando termine la primera sincronización, el cambio quedará hecho. Hasta entonces puedes volver a las recetas de antes.',
      stopped:
        'El cambio no pudo terminar. Las recetas de este dispositivo no se borraron. Puedes volver a las de antes y seguir como estabas.',
      goBack: 'Volver a las recetas de antes',
    },
    goBackDialog: {
      title: '¿Volver a las recetas de antes?',
      message:
        'Este dispositivo volverá a sincronizarse con las recetas de antes y dejará las de tu cuenta, que no se borran de la nube.',
      merged:
        'Lo que ya se juntó se queda en este dispositivo y también se subirá con las de antes.',
      /** A deletion wins in both spaces (decision 0024). */
      deleted:
        'Si alguna de tus recetas se eliminó en las de tu cuenta, también se eliminará en las de antes, en todos tus dispositivos. Podrás recuperarla en «Eliminadas recientemente» durante 30 días desde que se eliminó, salvo que ya se haya eliminado para siempre.',
      confirm: 'Volver',
      pending: 'Volviendo…',
    },
    /** After trying to go back. */
    oldPlaceGone: {
      inAccount:
        'No pudimos volver: este dispositivo ya no puede abrir las recetas de antes, porque alguien generó un código nuevo o las eliminó de la nube. Sigue con las de tu cuenta, y sus recetas no se borraron. Si tienes el código nuevo de las de antes, desconecta este dispositivo y únelo con él.',
      /** The account's space no longer has this device either. */
      removed:
        'No pudimos volver: este dispositivo ya no puede abrir las recetas de antes, porque alguien generó un código nuevo o las eliminó de la nube. Sus recetas siguen aquí. Para volver a sincronizarlas, desconecta este dispositivo y únelo otra vez.',
    },
    /** Another device left this space for the one of a Google account. It may be back: nobody knows. */
    spaceMoved: {
      withGoogle:
        'Uno de tus dispositivos cambió a las recetas de una cuenta de Google. Mientras siga con ellas, no se sincroniza con este. Si quieres cambiar este también, toca «Continuar con Google» y entra con la misma cuenta.',
      withCode:
        'Uno de tus dispositivos cambió a las recetas de una cuenta de Google. Mientras siga con ellas, no se sincroniza con este. Si quieres cambiar este también, genera un código en aquel dispositivo, desconecta este y únelo con ese código. Sus recetas y fotos se conservan.',
    },
    disconnectDialog: {
      title: '¿Dejar de sincronizar?',
      message:
        'Las recetas de este dispositivo no se borrarán, pero dejarán de sincronizarse. También olvidará el código.',
      saveCode:
        'Si es tu único dispositivo conectado, guarda antes el código: sin él no podrás recuperar tus recetas de la nube.',
      codeInDoubt:
        'Tal vez tu código ya no funciona. Si no tienes otro dispositivo conectado, no podrás recuperar tus recetas de la nube. Antes genera un código nuevo y guárdalo.',
      /** On a device that got in with Google, instead of `message`. */
      messageWithoutCode:
        'Las recetas de este dispositivo no se borrarán, pero dejarán de sincronizarse.',
      noCode:
        'Este dispositivo no tiene el código. Sin él, si no tienes otro dispositivo conectado, tal vez no puedas recuperar tus recetas de la nube. Antes genera un código nuevo y guárdalo.',
      noCodeButGoogle:
        'Este dispositivo no tiene el código. Para volver a conectarlo tendrás que entrar con la misma cuenta de Google. Si quieres tener también otra forma de volver, antes genera un código nuevo y guárdalo.',
      revoked:
        'Las recetas de este dispositivo no se borrarán. Para volver a conectarlo necesitas el código actual, que puedes ver en un dispositivo conectado. Si ya no tienes ninguno, podrás crear otro código con las recetas de este dispositivo.',
      unreadable:
        'Borraremos solo los datos de sincronización que no pudimos leer, no las recetas. Si este dispositivo estaba conectado, necesitarás el código para volver a conectarlo.',
      /** The cloud copy is gone, so there is no code to join with. */
      spaceDeleted:
        'Las recetas y fotos de este dispositivo no se borrarán. Después podrás crear un código para volver a sincronizar.',
      confirm: 'Desconectar',
    },
    deleteData: 'Eliminar mis datos de la nube',
    deleteDialog: {
      title: '¿Eliminar tus datos de la nube?',
      cloud:
        'Se borrará la copia de tus recetas, fotos, menús y lista del súper que está en la nube, y tu código dejará de funcionar. No se puede deshacer.',
      cloudWithGoogle:
        'Se borrará la copia de tus recetas, fotos, menús y lista del súper que está en la nube. Ya no podrás entrar a ella con tu código ni con Google. No se puede deshacer.',
      devices:
        'Todos tus dispositivos dejarán de sincronizarse. Cada uno conservará las recetas y fotos que tiene.',
      pending: 'Lo que un dispositivo todavía no haya recibido se quedará solo donde está.',
      /** This device may lack something that only the cloud has. */
      behind:
        'Este dispositivo todavía no está al día. Mejor espera a que diga «Sincronizado»: si algo está solo en la nube, se perderá.',
      backup: 'Si quieres, guarda antes una copia en un archivo.',
      /** Instead of all that, while nothing is saved here: the cloud may have the only copy. */
      notKept:
        'Ahora este dispositivo no está guardando tus recetas, así que podrías perderlas. Elimina los datos desde otro dispositivo, o inténtalo aquí cuando se resuelva.',
      /** The same, until this device has got all that the cloud has. */
      firstSync:
        'Este dispositivo todavía no termina su primera sincronización, así que algunas recetas podrían estar solo en la nube. Espera a que diga «Sincronizado», o elimina los datos desde otro dispositivo.',
      confirm: 'Eliminar de la nube',
      pendingLabel: 'Eliminando…',
      errors: {
        notAsked:
          'No hay conexión, así que no se eliminó nada. Inténtalo cuando vuelva tu internet.',
        unknown:
          'No recibimos respuesta, así que no sabemos si se eliminaron. Revisa tu conexión a internet e inténtalo de nuevo. Las recetas de este dispositivo siguen aquí.',
        notFinished:
          'El servidor no pudo confirmar que se eliminaron. Inténtalo de nuevo en unos minutos. Las recetas de este dispositivo siguen aquí.',
        revoked:
          'Este dispositivo ya no está conectado. Puede ser porque los datos ya se eliminaron, o porque otro dispositivo generó un código nuevo. En ese caso, elimínalos desde ese dispositivo.',
      },
    },
    replaceCode: 'Generar código nuevo',
    replaceDialog: {
      title: '¿Generar un código nuevo?',
      others:
        'Tus otros dispositivos se desconectarán. Conservarán sus recetas, pero tendrás que unirlos otra vez con el código nuevo.',
      oldCode:
        'El código anterior y su QR dejarán de funcionar. Este dispositivo seguirá conectado.',
      /** Instead of `oldCode`, on a device that doesn't know whether there is one. */
      anyOldCode:
        'Si ya tenías un código, ese y su QR dejarán de funcionar. Este dispositivo seguirá conectado.',
      removesGoogle:
        'La cuenta de Google que ahora abre estas recetas dejará de abrirlas, porque este dispositivo no entró con ella. Quien la use necesitará el código nuevo.',
      googleRemoved:
        'La cuenta de Google ya no abre estas recetas. Ahora solo se entra con un código.',
      confirm: 'Generar código',
      pending: 'Generando…',
      doneTitle: 'Este es tu código nuevo',
      howToUse:
        'En cada uno de tus otros dispositivos, abre Ajustes, toca «Desconectar para volver a unirlo» y después «Tengo un código».',
      notSaved:
        'Este dispositivo no pudo guardar el código nuevo. Cópialo ahora, porque no podremos mostrarlo otra vez. El anterior ya no funciona.',
      notSavedInDoubt:
        'Este dispositivo no pudo guardar el código nuevo, y tal vez ya se pidió otro después. Cópialo ahora, porque no podremos mostrarlo otra vez. Si no funciona, genera otro.',
      /** After an error, when the server surely did nothing. */
      unchanged: 'Tu código no cambió.',
      /** The same two cases on a device that had no code. */
      noneMade: 'No se generó un código nuevo.',
      notReceived: 'Tal vez se generó uno que no recibimos, así que genera otro.',
      /** After an error, or if another tab asked too. The app checks it once nothing can change it. */
      inDoubt:
        'Tal vez tu código ya cambió, así que no uses el anterior por ahora. Espera un minuto mientras lo comprobamos. Si la duda sigue, genera otro.',
      /** The same, once the server has said it. */
      isOld: 'Tu código anterior ya no funciona. Genera otro y guárdalo.',
    },
    unreadable: {
      title: 'No pudimos leer los datos de sincronización',
      message: 'Este dispositivo no se está sincronizando. Sus recetas no se borraron.',
      stillUnreadable:
        'Lo intentamos otra vez y no se pudo. Las recetas de este dispositivo no se borraron.',
      forget: 'Empezar de nuevo',
    },
    /** For a link opened on a device that is in a space already. */
    linkNotUsed: {
      mayBeOld:
        'Este dispositivo ya está conectado, y el código de ese enlace tal vez ya no funciona.',
      sameCode: 'Este dispositivo ya está conectado con el código de ese enlace.',
      otherCode:
        'Este dispositivo ya está conectado, así que no usamos el código del enlace. Si quieres usarlo, primero desconecta este dispositivo y luego abre otra vez el enlace.',
    },
    showCode: 'Mostrar código',
    hideCode: 'Ocultar código',
    codeMayBeOld:
      'Tal vez tu código ya no funciona, así que no lo mostramos. Si acabas de pedir uno nuevo, espera un minuto con internet mientras lo comprobamos. Si este aviso sigue, genera otro y guárdalo: sin él no podrás unir otros dispositivos, ni recuperar tus recetas de la nube si pierdes este.',
    /** The server said so. */
    codeIsOld:
      'Tu código ya no funciona. Genera otro y guárdalo: sin él no podrás unir otros dispositivos, ni recuperar tus recetas de la nube si pierdes este.',
    /** On a device that got in with Google. */
    noCode:
      'Este dispositivo entró con Google, así que no tiene el código. Para unir otro con un código, búscalo en un dispositivo que lo tenga. Si ninguno lo tiene, genera uno nuevo aquí.',
    /** The same, by what the server says of Google: no account, or not the one it got in with. */
    noWayBack: {
      none: 'Este dispositivo sigue conectado, pero no tiene el código y ninguna cuenta de Google abre ya estas recetas. Genera un código y guárdalo: sin él, si pierdes este dispositivo no podrás recuperar tus recetas de la nube.',
      other_device:
        'Este dispositivo sigue conectado, pero no tiene el código y no entró con la cuenta de Google que ahora abre estas recetas. Genera un código y guárdalo: sin él, si pierdes este dispositivo tal vez no puedas recuperar tus recetas de la nube.',
    },
    /** Added to `spaceFull`: signing in would lead there again. */
    fullWithGoogle:
      'La cuenta de Google seguirá abriendo el espacio lleno. Para entrar al nuevo, usa el código.',
    /** Instead of `fullWithGoogle`, where the account can be taken away. */
    fullTakeGoogleAway:
      'La cuenta de Google seguirá abriendo el espacio lleno. Si quieres usarla con el nuevo, quítala de aquí antes de desconectar este dispositivo, y conéctala después de crear el código.',
    disconnect: 'Desconectar este dispositivo',
    leaveToJoin: 'Desconectar para volver a unirlo',
    retry: 'Reintentar',
    nextTry: (time: string) => `Próximo intento: ${time}`,
    heldUntil: (time: string) => `Se sincronizarán después de: ${time}`,
    status: {
      connecting: { title: 'Conectando…' },
      firstSync: {
        title: 'Primera sincronización en curso',
        detail: 'Puede tardar unos minutos. Deja la app abierta.',
        problem: 'Hubo un problema y todavía no termina. Lo intentaremos de nuevo pronto.',
        /** It can't end while this device doesn't save. */
        notKept: {
          title: 'La primera sincronización no puede terminar',
          saveFailed: 'No pudimos guardar en este dispositivo. Intenta liberar espacio.',
          memoryOnly: 'No pudimos leer tus datos guardados. Cierra la app y vuelve a abrirla.',
          refused: 'Este dispositivo no permite que la app guarde datos.',
        },
        progress: (done: number, total: number) => `Recetas subidas: ${done} de ${total}`,
      },
      synced: { title: 'Sincronizado' },
      notKept: {
        title: 'Conectado, pero sin guardar aquí',
        detail: 'Tus cambios se sincronizan, pero este dispositivo no los está guardando.',
      },
      working: {
        title: 'Sincronizando…',
        recipesLeft: (count: number) =>
          count === 1 ? 'Falta 1 receta por subir.' : `Faltan ${count} recetas por subir.`,
      },
      problem: {
        title: 'Faltan cambios por sincronizar',
        detail: 'Hubo un problema. Lo intentaremos de nuevo pronto.',
      },
      held: {
        title: 'Algunos cambios están en espera',
        detail:
          'Tienen una hora adelantada. Revisa que la hora de tus dispositivos sea correcta; los cambios se sincronizarán solos.',
      },
      waiting: {
        hidden: { title: 'En pausa', detail: 'Seguirá cuando vuelvas a la app.' },
        noConnection: {
          title: 'No pudimos conectarnos',
          detail: 'Puede ser tu internet o nuestro servidor. Lo intentaremos de nuevo.',
        },
        serverBusy: {
          title: 'El servidor está ocupado',
          detail: 'Tus cambios se sincronizarán más tarde.',
        },
        adjusting: {
          title: 'Faltan cambios por sincronizar',
          detail: 'Hubo un problema y lo intentaremos de otra forma.',
        },
        dailyChanges: {
          title: 'Se alcanzó el límite de cambios de hoy',
          detail: 'Tus cambios se sincronizarán más tarde.',
        },
        dailyConnections: {
          title: 'Se alcanzó el límite de conexiones de hoy',
          detail: 'Tus cambios se sincronizarán más tarde.',
        },
        wrongClock: {
          title: 'La hora de este dispositivo está mal',
          detail: 'Corrígela en la configuración del dispositivo y toca «Reintentar».',
        },
      },
      offline: {
        title: 'Sin conexión',
        detail: 'Tus cambios se sincronizarán cuando vuelva tu internet.',
      },
      notLoaded: {
        title: 'No pudimos cargar la sincronización',
        browser: 'Si tienes internet, recarga la página.',
        phone: 'Cierra la app y vuelve a abrirla.',
      },
      stopped: {
        spaceDeleted: {
          title: 'La sincronización terminó',
          detail:
            'La copia de la nube ya se eliminó o se está eliminando, así que tus dispositivos ya no se sincronizan. Las recetas y fotos de este dispositivo siguen aquí. Para volver a sincronizar, desconéctalo y crea un código.',
        },
        // Also how a device that was away finds out that the cloud copy was deleted.
        revoked: {
          title: 'Este dispositivo ya no está conectado',
          detail:
            'Puede ser porque otro dispositivo generó un código nuevo o eliminó la copia de la nube. Las recetas de este dispositivo no se borraron, pero ya no se sincronizan. Para volver a unirlo, desconéctalo y usa el código actual, o crea uno si ya no tienes.',
        },
        spaceFull: {
          title: 'Tu espacio en la nube está lleno',
          detail:
            'Las recetas de este dispositivo no se borraron, pero ya no se sincronizan. Para tener espacio otra vez, toca «Desconectar este dispositivo» y después «Crear un código». Luego desconecta cada uno de tus otros dispositivos y únelo con «Tengo un código» y el código nuevo. Sus recetas y fotos se conservan. Si ya creaste el código nuevo en otro dispositivo, úsalo aquí. Si el espacio nuevo también se llena, elimina para siempre las recetas que no uses y repite estos pasos.',
        },
        tooManyConnections: {
          title: 'Hay demasiadas conexiones abiertas',
          browser: 'Cierra otras pestañas de la app, espera unos minutos y toca «Reintentar».',
          phone: 'Espera unos minutos y toca «Reintentar».',
        },
        partTooLarge: {
          title: 'Hay algo demasiado grande para sincronizar',
          detail: 'Puede ser una receta con un texto muy largo. Acórtalo y toca «Reintentar».',
        },
        invalid: {
          title: 'La sincronización se detuvo',
          detail:
            'Hubo un problema. Las recetas de este dispositivo no se borraron. Toca «Reintentar». Si vuelve a pasar, cierra la app y ábrela de nuevo.',
        },
        mockRecipes: {
          title: 'Las recetas de prueba no se sincronizan',
          detail: 'Quítalas para sincronizar.',
        },
      },
    },
    /** What the server refused, if it was one long text. */
    tooLarge: {
      recipe: (name: string) => `${name} tiene un texto demasiado largo`,
      other: 'Hay un texto demasiado largo',
      detail:
        'No cabe en la nube, y mientras tanto este dispositivo no se sincroniza. Acórtalo y toca «Reintentar».',
      /** The recipe is in «Eliminadas recientemente», where it can't be opened. */
      deletedDetail:
        'Está en «Eliminadas recientemente». No cabe en la nube, y mientras tanto este dispositivo no se sincroniza. Elimínala para siempre, o recupérala para acortar el texto, y toca «Reintentar».',
      otherDetail:
        'No cabe en la nube, y mientras tanto este dispositivo no se sincroniza. Puede estar en tu lista del súper o en «Siempre tengo». Acórtalo y toca «Reintentar».',
    },
    /** Outside Ajustes, when sync needs the person. The titles are those of the card. */
    notices: {
      spaceDeleted:
        'La copia de la nube ya se eliminó o se está eliminando. Las recetas y fotos de este dispositivo siguen aquí.',
      revoked: 'Sus recetas no se borraron, pero ya no se sincronizan.',
      spaceFull:
        'Este dispositivo dejó de sincronizarse. Sus recetas no se borraron. En Ajustes te decimos qué hacer.',
      partTooLarge: 'Este dispositivo dejó de sincronizarse. Sus recetas no se borraron.',
      longText: 'Este dispositivo no se sincronizará hasta que lo acortes.',
      longTextDeleted:
        'Está en «Eliminadas recientemente». Este dispositivo no se sincronizará hasta que la elimines para siempre o la acortes.',
      tooManyConnections: 'Tus cambios aquí no se están sincronizando.',
      wrongClock: 'No se sincronizará hasta que la corrijas.',
      notLoaded: {
        browser: 'Recarga la página para sincronizar.',
        phone: 'Cierra la app y vuelve a abrirla para sincronizar.',
      },
      invalid: 'Hubo un problema. Tus recetas no se borraron.',
      codeInDoubt: {
        title: 'Tal vez tu código ya no funciona',
        message: 'Genera uno nuevo en Ajustes y guárdalo para no perder tus recetas de la nube.',
      },
      codeOld: {
        title: 'Tu código ya no funciona',
        message: 'Genera uno nuevo en Ajustes y guárdalo para no perder tus recetas de la nube.',
      },
      noWayBack: {
        title: 'Guarda un código para no perder tus recetas',
        message:
          'Este dispositivo no tiene otra forma de volver a tus recetas de la nube. Genera un código en Ajustes y guárdalo.',
      },
      spaceMoved: {
        title: 'Un dispositivo cambió a una cuenta de Google',
        browser:
          'Mientras siga ahí, no se sincroniza con este. En Ajustes puedes cambiar este también a la misma cuenta.',
        phone:
          'Mientras siga ahí, no se sincroniza con este. En Ajustes te decimos cómo cambiar este también.',
      },
      open: 'Ver en Ajustes',
    },
    errors: {
      invalid_code: 'Ese código no es válido. Revisa que esté completo: son 28 letras y números.',
      code_not_found: 'No encontramos ese código. Revisa que sea el actual, porque pudo cambiar.',
      daily_limit: 'Se alcanzó el límite de intentos de hoy. Inténtalo de nuevo mañana.',
      space_has_account:
        'Estas recetas ya se abren con otra cuenta de Google. Entra con esa, o quítala antes de conectar otra.',
      already_here: 'Este dispositivo ya está en las recetas de esa cuenta.',
      invalid_grant:
        'Pasó demasiado tiempo desde que entraste con Google, o ese intento ya se usó. Entra otra vez.',
      account_without_space: 'Esa cuenta de Google no tiene recetas en la nube.',
      account_has_space: 'Esa cuenta de Google ya tiene recetas en la nube.',
      bot_check:
        'No pudimos comprobar que eres una persona. Revisa tu conexión a internet e inténtalo de nuevo.',
      revoked: 'Este dispositivo ya no está conectado.',
      not_asked: 'No hay conexión. Inténtalo cuando vuelva tu internet.',
      offline: 'No recibimos respuesta. Revisa tu conexión a internet e inténtalo de nuevo.',
      storage: {
        browser:
          'No pudimos guardar datos en este navegador. Revisa si los bloquea o si falta espacio, e inténtalo de nuevo.',
        phone: 'No pudimos guardar datos en este dispositivo. Libera espacio e inténtalo de nuevo.',
      },
      unavailable: 'El servidor no pudo responder. Inténtalo de nuevo más tarde.',
      busy: 'Todavía estamos terminando lo anterior. Espera un momento e inténtalo de nuevo.',
      already_member: 'Este dispositivo ya está conectado, quizá desde otra pestaña.',
      not_member: 'Este dispositivo no está conectado.',
      /** Another one asked now would end the same way until the earlier request can't count. */
      code_in_doubt:
        'El código nuevo ya se pidió, pero todavía no sabemos si es el último. Espera un minuto con internet: si funciona, lo verás aquí. Si no aparece, genera otro.',
    },
    /** True also for a sample used long ago, on a device that joins again (`findLostRecipes`). */
    lost: {
      untitled: 'Una receta',
      quoted: (title: string) => `«${title}»`,
      one: {
        title: (name: string) => `${name} se eliminó en otro dispositivo`,
        message: 'También se eliminó aquí, con los cambios que tenía.',
        recoverable:
          'También se eliminó aquí, pero guardamos los cambios que tenía. Puedes recuperarla en Ajustes, en «Eliminadas recientemente».',
      },
      many: {
        title: (count: number) => `Se eliminaron ${count} recetas en otro dispositivo`,
        titleOver: (count: number) => `Se eliminaron más de ${count} recetas en otro dispositivo`,
        message: (names: string) =>
          `También se eliminaron aquí, con los cambios que tenían: ${names}.`,
        recoverable: (names: string) =>
          `Guardamos los cambios que tenían. Puedes recuperarlas en Ajustes, en «Eliminadas recientemente»: ${names}.`,
        /** Only the names of those that are gone: the others are in that list. */
        someRecoverable: (names: string) =>
          `Puedes recuperar algunas en Ajustes, en «Eliminadas recientemente». Estas ya no, con los cambios que tenían: ${names}.`,
      },
      more: (count: number) => `${count} más`,
      andOthers: 'entre otras',
      dismiss: 'Entendido',
    },
  },
  chef: {
    errors: {
      offline: 'No hay conexión. Revisa tu internet e inténtalo de nuevo.',
      daily_limit: 'Ya usaste todas tus consultas a CHEF de hoy. Mañana podrás usarlo de nuevo.',
      bot_check: 'No pudimos comprobar que eres una persona. Inténtalo de nuevo.',
      no_match:
        'CHEF no encontró recetas guardadas que coincidan. Prueba con otras preferencias o agrega más recetas.',
      unavailable: 'CHEF no está disponible por ahora. Inténtalo más tarde.',
      invalid: 'No se pudo enviar tu solicitud. Revisa los datos e inténtalo de nuevo.',
    },
    chat: {
      title: 'CHEF',
      intro:
        'Pregúntame lo que quieras sobre cocina. Tus recetas guardadas son mi punto de partida.',
      starters: [
        '¿Qué puedo cocinar con lo que tengo?',
        '¿Cómo puedo sustituir un ingrediente?',
        '¿Qué cocino hoy para la comida?',
      ],
      inputLabel: 'Mensaje para CHEF',
      inputPlaceholder: 'Escribe tu pregunta',
      send: 'Enviar',
      thinking: 'CHEF está pensando…',
      newConversation: 'Nueva conversación',
      newConversationConfirm: '¿Borrar esta conversación? No se puede deshacer.',
      newConversationYes: 'Borrar',
      newConversationNo: 'Cancelar',
      remaining: (remaining: number) =>
        remaining === 1 ? 'Te queda 1 consulta hoy' : `Te quedan ${remaining} consultas hoy`,
      you: 'Tú',
      chef: 'CHEF',
      retry: 'Reintentar',
      unanswered: 'CHEF no respondió esta pregunta.',
    },
    recipeChat: {
      open: 'Pregúntale a CHEF',
      title: (recipe: string) => `CHEF: ${recipe}`,
      intro: 'Pregúntame sobre esta receta. Solo respondo con lo que tiene tu receta guardada.',
      starters: [
        '¿Puedo hacerla sin horno?',
        '¿Por qué ingrediente puedo cambiar uno que me falta?',
        '¿Cómo la guardo y por cuánto tiempo?',
      ],
      newConversation: 'Nueva conversación',
      close: 'Cerrar',
    },
    menu: {
      title: 'Generar con CHEF',
      intro:
        'CHEF arma tu semana solo con tus recetas guardadas. Antes de aplicarla verás una vista previa.',
      noRecipes:
        'Aún no tienes recetas guardadas. Agrega algunas para que CHEF pueda planear tu semana.',
      cuisines: 'Tipo de cocina',
      cuisinesHint:
        'Si eliges alguna, CHEF usará solo esas cocinas. Si no eliges ninguna, variará.',
      meals: 'Tiempos de comida',
      lunchAlways: 'La comida siempre se planea.',
      servings: 'Porciones por platillo',
      generate: 'Generar',
      generating: 'CHEF está armando tu semana…',
      cancel: 'Cancelar',
      previewTitle: 'Propuesta de CHEF',
      dishLine: (title: string, servings: string) => `${title} · ${servings}`,
      apply: 'Aplicar a la semana',
      replaceWeek: 'Reemplazar la semana',
      fillGaps: 'Solo llenar los huecos',
      weekHasDishes: 'Esta semana ya tiene platillos. ¿Qué hacemos con ellos?',
      back: 'Regresar',
      discard: 'Descartar',
      nothingToFill: 'No hay huecos libres donde CHEF pueda agregar platillos.',
    },
    botCheckTitle: 'Comprobando que eres una persona',
    botCheckCancel: 'Cancelar',
  },
  randomMenu: {
    title: 'Menú al azar',
    intro:
      'Elige un plato fuerte de tus recetas para cada comida. Sin postres ni bebidas como plato principal, y sin repetir hasta usar todos. No necesita internet ni usa consultas.',
    noMains:
      'Necesitas al menos una receta de tipo plato fuerte para armar un menú al azar. Agrega una o cambia el tipo de platillo de una receta.',
    previewTitle: 'Propuesta al azar',
    another: 'Otra propuesta',
    apply: 'Aplicar a la semana',
    replaceWeek: 'Reemplazar la semana',
    fillGaps: 'Solo llenar los huecos',
    weekHasDishes: 'Esta semana ya tiene platillos. ¿Qué hacemos con ellos?',
    nothingToFill: 'No hay huecos libres donde agregar platillos.',
    cancel: 'Cancelar',
  },
  /** Unit labels by code (decision 0012): `one` for a quantity of 1, `other` otherwise. */
  units: {
    g: { one: 'g', other: 'g' },
    kg: { one: 'kg', other: 'kg' },
    ml: { one: 'ml', other: 'ml' },
    l: { one: 'l', other: 'l' },
    cup: { one: 'taza', other: 'tazas' },
    tbsp: { one: 'cucharada', other: 'cucharadas' },
    tsp: { one: 'cucharadita', other: 'cucharaditas' },
    piece: { one: 'pieza', other: 'piezas' },
    clove: { one: 'diente', other: 'dientes' },
    stick: { one: 'raja', other: 'rajas' },
    slice: { one: 'rebanada', other: 'rebanadas' },
    can: { one: 'lata', other: 'latas' },
    pinch: { one: 'pizca', other: 'pizcas' },
  },
} as const;

export type Strings = typeof es;
