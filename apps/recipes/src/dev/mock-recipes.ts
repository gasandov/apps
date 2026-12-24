import { parseQuantity } from '@/lib/parse-quantity';
import type { IngredientLine, RecipeInput } from '@/store/recipes';
import { isUnitCode } from '@apps/shared';

/**
 * Made-up recipes for local testing (`pnpm start:mock`): 100 written by hand, and
 * variants of them for the larger sets. Development only:
 * import this folder only from inside an `if (__DEV__)` block, so production
 * builds leave it out. The data is fixed, so every run shows the same list.
 */

/**
 * title | cuisine | course | servings | prep minutes | cook minutes | ingredients | steps
 *
 * Ingredients are separated by ";" and written "500 g pasta (cocida)", with a
 * unit code or none ("2 huevo"); with no amount they are "al gusto" lines.
 * Steps are separated by "/". Empty minutes mean the time is unknown.
 */
const ROWS = `
Tacos al pastor|Mexicana|Plato fuerte|6|30|25|1 kg carne de cerdo;4 piece chile guajillo;0.5 piece piña;24 piece tortilla de maíz;1 piece cebolla;cilantro;sal|Licúa los chiles y marina la carne./Asa la carne con la piña./Sirve en tortillas con cebolla y cilantro.
Tacos de pescado|Mexicana|Plato fuerte|4|20|15|600 g filete de pescado;1 cup harina;12 piece tortilla de maíz;2 cup col (rallada);0.5 cup mayonesa;2 piece limón;sal|Capea el pescado con la harina./Fríelo hasta que dore./Arma los tacos con col y mayonesa.
Tacos de papa|Mexicana|Antojito|4|15|20|500 g papa;12 piece tortilla de maíz;100 g queso fresco;1 cup aceite;sal|Cuece y machaca las papas./Rellena las tortillas./Fríelas hasta que estén doradas.
Tacos dorados de pollo|Mexicana|Plato fuerte|4|20|20|500 g pechuga de pollo;16 piece tortilla de maíz;1 cup crema;100 g queso fresco;0.5 piece lechuga;sal|Cuece y deshebra el pollo./Enrolla las tortillas con pollo y fríelas./Sirve con lechuga, crema y queso.
Enchiladas verdes|Mexicana|Plato fuerte|4|20|30|12 piece tortilla de maíz;500 g tomate verde;2 piece chile serrano;400 g pechuga de pollo;0.5 cup crema;1 clove ajo;sal|Hierve los tomates y los chiles y licúalos con el ajo./Rellena las tortillas con pollo./Baña con la salsa y agrega crema.
Enchiladas rojas|Mexicana|Plato fuerte|4|20|30|12 piece tortilla de maíz;5 piece chile guajillo;3 piece jitomate;200 g queso fresco;0.25 piece cebolla;2 clove ajo;sal|Remoja los chiles y licúalos con el jitomate./Pasa las tortillas por la salsa./Rellena con queso y dobla.
Enchiladas suizas|Mexicana|Plato fuerte|6|25|35|18 piece tortilla de maíz;600 g pechuga de pollo;500 g tomate verde;1.5 cup crema;300 g queso manchego;sal|Prepara la salsa con el tomate y la crema./Rellena las tortillas de pollo./Cubre de salsa y queso y gratina.
Chilaquiles verdes|Mexicana|Desayuno|2|10|15|200 g totopos;300 g tomate verde;1 piece chile serrano;0.25 cup crema;2 huevo;50 g queso fresco|Prepara la salsa verde./Calienta los totopos en la salsa./Sirve con huevo, crema y queso.
Mole poblano|Mexicana|Plato fuerte|8|60|120|2 kg pollo (en piezas);6 piece chile ancho;4 piece chile pasilla;90 g chocolate de mesa;100 g almendra;50 g ajonjolí;1 stick canela;3 piece jitomate;1.5 l caldo de pollo;3 clove ajo;sal|Tuesta los chiles, la almendra y el ajonjolí./Licúa todo con el caldo./Cocina el mole a fuego bajo./Agrega el pollo ya cocido y sirve.
Pozole rojo|Mexicana|Pozole|10|30|180|1 kg maíz pozolero;1.5 kg carne de cerdo;6 piece chile guajillo;1 piece cebolla;5 clove ajo;0.5 piece lechuga;6 piece rábano;orégano;sal|Cuece el maíz con la carne./Licúa los chiles y cuélalos sobre la olla./Hierve hasta que el maíz reviente./Sirve con lechuga, rábano y orégano.
Pozole verde|Mexicana|Pozole|8|30|150|1 kg maíz pozolero;1 kg pechuga de pollo;500 g tomate verde;100 g pepita de calabaza;2 piece chile poblano;1 piece cebolla;sal|Cuece el maíz y el pollo./Licúa tomate, pepita y chile poblano./Agrega la salsa y hierve 20 minutos.
Cochinita pibil|Yucateca|Plato fuerte|8|30|210|2 kg carne de cerdo;100 g achiote;1.5 cup jugo de naranja;1 piece cebolla morada;4 piece limón;sal|Disuelve el achiote en el jugo./Marina la carne toda la noche./Hornea tapada hasta que se deshebre./Sirve con cebolla morada.
Sopa de lima|Yucateca|Sopa|4|15|35|400 g pechuga de pollo;1.5 l caldo de pollo;3 piece lima;2 piece jitomate;4 piece tortilla de maíz;0.5 piece cebolla;sal|Cuece el pollo en el caldo./Sofríe jitomate y cebolla y agrégalos./Añade jugo de lima y tiras de tortilla frita.
Papadzules|Yucateca|Plato fuerte|4|25|20|12 piece tortilla de maíz;8 huevo (cocido);200 g pepita de calabaza;3 piece jitomate;epazote;sal|Muele la pepita con caldo de epazote./Rellena las tortillas de huevo./Baña con las dos salsas.
Chiles en nogada|Mexicana|Plato fuerte|6|90|60|6 piece chile poblano;500 g carne molida de res;1 piece manzana;1 piece pera;1 piece durazno;100 g nuez de Castilla;1 cup crema;1 piece granada;perejil;sal|Asa y pela los chiles./Guisa la carne con la fruta./Licúa la nuez con la crema./Rellena, baña y decora con granada y perejil.
Chiles rellenos de queso|Mexicana|Plato fuerte|4|30|25|4 piece chile poblano;300 g queso Oaxaca;4 huevo;0.5 cup harina;4 piece jitomate;1 clove ajo;1 cup aceite;sal|Asa, pela y desvena los chiles./Rellénalos de queso y capéalos./Fríelos y sirve en caldillo de jitomate.
Sopa de tortilla|Mexicana|Sopa|4|15|25|8 piece tortilla de maíz;4 piece jitomate;1 piece chile pasilla;1.5 l caldo de pollo;1 piece aguacate;100 g queso fresco;1 clove ajo;sal|Fríe la tortilla en tiras./Licúa el jitomate con el ajo y hierve con el caldo./Sirve con aguacate, queso y chile.
Sopa de fideo|Mexicana|Sopa|4|5|20|200 g fideo;3 piece jitomate;0.25 piece cebolla;1 clove ajo;1 l caldo de pollo;2 tbsp aceite;sal|Dora el fideo en el aceite./Agrega el jitomate licuado./Vierte el caldo y cocina hasta que esté suave.
Sopa de fideo seco|Mexicana|Sopa|4|10|25|200 g fideo;3 piece jitomate;1 piece chile chipotle;1 clove ajo;2 cup caldo de pollo;0.25 cup crema;1 piece aguacate;sal|Dora el fideo./Agrega la salsa de jitomate con chipotle./Cocina hasta que se seque y sirve con crema.
Caldo de res|Mexicana|Caldo|6|20|120|1 kg chambarete de res;2 piece elote;2 piece zanahoria;2 piece calabacita;3 piece papa;0.5 piece col;0.5 piece cebolla;sal|Cuece la carne con la cebolla./Agrega primero elote, papa y zanahoria./Añade calabacita y col al final.
Caldo tlalpeño|Mexicana|Caldo|6|15|40|500 g pechuga de pollo;1 can garbanzo;2 piece zanahoria;1 piece chile chipotle;1 piece aguacate;2 l caldo de pollo;sal|Cuece el pollo en el caldo./Agrega verduras, garbanzo y chipotle./Sirve con aguacate.
Crema de elote|Mexicana|Crema|4|10|20|3 cup grano de elote;2 cup leche;1 cup caldo de pollo;2 tbsp mantequilla;0.25 piece cebolla;sal;pimienta|Sofríe la cebolla en mantequilla./Licúa el elote con la leche./Cocina con el caldo hasta que espese.
Crema de calabaza|Internacional|Crema|4|10|25|800 g calabaza;1 piece papa;2 cup caldo de verduras;0.5 cup crema;1 clove ajo;sal;pimienta|Cuece la calabaza y la papa en el caldo./Licúa todo./Calienta con la crema.
Crema de champiñones|Francesa|Crema|4|10|25|400 g champiñón;2 tbsp mantequilla;2 tbsp harina;2 cup leche;1 cup caldo de verduras;sal;pimienta|Saltea los champiñones./Agrega la harina y después la leche./Hierve hasta que espese.
Guacamole|Mexicana|Botana|4|10||3 piece aguacate;1 piece jitomate;0.25 piece cebolla;1 piece chile serrano;1 piece limón;cilantro;sal|Machaca los aguacates./Mezcla con lo demás picado finamente.
Pico de gallo|Mexicana|Botana|4|10|0|4 piece jitomate;0.5 piece cebolla;1 piece chile serrano;2 piece limón;cilantro;sal|Pica todo en cubos pequeños./Mezcla con limón y sal.
Ceviche de sierra|Mexicana|Entrada|6|40||1 kg filete de pescado;12 piece limón;3 piece jitomate;1 piece cebolla morada;2 piece pepino;2 piece chile serrano;cilantro;sal|Cubre el pescado con el jugo de limón y refrigera./Escurre y mezcla con las verduras./Sirve con tostadas.
Aguachile verde|Sinaloense|Entrada|4|25||800 g camarón;10 piece limón;4 piece chile serrano;1 piece pepino;0.5 piece cebolla morada;cilantro;sal|Abre los camarones en mariposa./Licúa limón, chile y cilantro./Baña los camarones y sirve de inmediato.
Queso fundido con chorizo|Norteña|Botana|4|5|15|400 g queso Oaxaca;150 g chorizo;8 piece tortilla de harina|Fríe el chorizo./Funde el queso y cúbrelo con chorizo./Sirve con tortillas.
Machaca con huevo|Norteña|Desayuno|4|10|10|150 g machaca;6 huevo;2 piece jitomate;0.5 piece cebolla;1 piece chile serrano;2 tbsp aceite|Sofríe las verduras y la machaca./Agrega los huevos y mueve hasta que cuajen.
Carne asada|Norteña|Plato fuerte|6|10|20|1.5 kg arrachera;4 piece limón;1 piece cebolla;12 piece tortilla de harina;sal;pimienta|Marina la carne con limón, sal y pimienta./Asa a fuego alto./Reposa cinco minutos y corta.
Frijoles charros|Norteña|Frijoles|6|15|90|500 g frijol pinto;150 g tocino;150 g chorizo;2 piece jitomate;1 piece cebolla;2 piece chile serrano;cilantro;sal|Cuece los frijoles./Fríe tocino, chorizo y verduras./Junta todo y hierve diez minutos.
Frijoles refritos|Mexicana|Guarnición|4|5|15|3 cup frijol negro (cocido);3 tbsp manteca;0.25 piece cebolla;sal|Dora la cebolla en la manteca./Agrega los frijoles y machácalos./Cocina hasta que se despeguen.
Arroz blanco|Mexicana|Arroz|4|5|20|1 cup arroz;2 cup agua;1 clove ajo;0.25 piece cebolla;2 tbsp aceite;sal|Fríe ligeramente el arroz con ajo y cebolla./Agrega el agua y la sal./Tapa y cocina a fuego bajo.
Arroz verde|Mexicana|Arroz|4|10|25|1 cup arroz;2 piece chile poblano;2 cup caldo de pollo;1 clove ajo;2 tbsp aceite;cilantro;sal|Licúa el chile con cilantro, ajo y caldo./Fríe el arroz y agrega lo licuado./Tapa hasta que se seque.
Arroz a la tumbada|Veracruzana|Plato fuerte|6|25|35|2 cup arroz;500 g camarón;300 g pulpo;300 g filete de pescado;4 piece jitomate;1.5 l caldo de pescado;epazote;sal|Sofríe el arroz con jitomate./Vierte el caldo y hierve./Agrega los mariscos y sirve caldoso.
Pescado a la veracruzana|Veracruzana|Plato fuerte|4|15|30|800 g filete de pescado;5 piece jitomate;0.5 cup aceituna;2 tbsp alcaparra;0.5 piece cebolla;2 clove ajo;3 tbsp aceite de oliva;sal|Haz la salsa con jitomate, cebolla y ajo./Añade aceitunas y alcaparras./Cocina el pescado en la salsa.
Tlayudas|Oaxaqueña|Antojito|2|15|15|2 piece tlayuda;1 cup frijol negro (molido);200 g queso Oaxaca;150 g tasajo;1 piece aguacate;1 cup col (rallada)|Unta la tlayuda con frijol./Agrega queso y tasajo asado./Dora sobre el comal y sirve con aguacate.
Tamales de rajas|Mexicana|Antojito|12|60|75|1 kg masa de maíz;300 g manteca;6 piece chile poblano;500 g queso fresco;30 piece hoja de maíz;2 tsp polvo para hornear;sal|Bate la manteca con la masa./Unta las hojas y rellena con rajas y queso./Cuece al vapor hasta que se despeguen.
Tamales de dulce|Mexicana|Postre|12|60|75|1 kg masa de maíz;300 g mantequilla;300 g azúcar;100 g pasa;30 piece hoja de maíz;1 pinch sal|Bate la mantequilla con el azúcar y la masa./Rellena las hojas y agrega pasas./Cuece al vapor.
Sopes de chorizo|Mexicana|Antojito|4|25|20|500 g masa de maíz;200 g chorizo;1 cup frijol negro (molido);0.5 piece lechuga;0.25 cup crema;100 g queso fresco|Forma los sopes y cuécelos./Pellizca las orillas y fríelos./Sirve con frijol, chorizo y lechuga.
Quesadillas de flor de calabaza|Mexicana|Antojito|4|15|15|300 g flor de calabaza;300 g queso Oaxaca;12 piece tortilla de maíz;0.25 piece cebolla;epazote|Guisa la flor con cebolla y epazote./Rellena las tortillas con queso y flor./Dora en el comal.
Huevos rancheros|Mexicana|Desayuno|2|5|10|4 huevo;4 piece tortilla de maíz;3 piece jitomate;1 piece chile serrano;0.25 piece cebolla;2 tbsp aceite;sal|Prepara la salsa./Fríe las tortillas y los huevos./Baña con la salsa.
Huevos a la mexicana|Mexicana|Desayuno|2|5|8|4 huevo;1 piece jitomate;0.25 piece cebolla;1 piece chile serrano;1 tbsp aceite;sal|Sofríe las verduras./Agrega los huevos y revuelve hasta que cuajen.
Molletes|Mexicana|Desayuno|2|5|8|2 piece bolillo;1 cup frijol negro (molido);150 g queso manchego;1 piece jitomate|Unta el pan con frijoles./Cubre con queso y gratina./Sirve con jitomate picado.
Ensalada de nopales|Mexicana|Ensalada|4|15|15|500 g nopal;2 piece jitomate;0.5 piece cebolla;100 g queso fresco;2 piece limón;orégano;cilantro;sal|Cuece y escurre los nopales./Mezcla con las verduras y el limón./Agrega queso y orégano.
Ensalada César|Internacional|Ensalada|4|15|0|1 piece lechuga;4 slice pan de caja;80 g queso parmesano;4 piece anchoa;1 clove ajo;1 piece limón;0.25 cup aceite de oliva|Tuesta el pan en cubos./Mezcla el aderezo de anchoa, ajo y limón./Integra todo y agrega queso.
Ensalada griega|Griega|Ensalada|4|15||4 piece jitomate;1 piece pepino;0.5 piece cebolla morada;200 g queso feta;0.5 cup aceituna;3 tbsp aceite de oliva;orégano|Corta las verduras en trozos grandes./Agrega aceitunas y queso./Aliña con aceite y orégano.
Ensalada caprese|Italiana|Ensalada|2|10||3 piece jitomate;250 g queso mozzarella;2 tbsp aceite de oliva;albahaca;sal;pimienta|Corta jitomate y queso en rodajas./Alterna en un plato y aliña.
Ensalada de atún|Internacional|Ensalada|2|10||2 can atún;0.5 cup mayonesa;1 piece zanahoria;0.5 cup chícharo;1 piece limón;sal|Escurre el atún./Mezcla con las verduras, la mayonesa y el limón.
Espagueti a la boloñesa|Italiana|Plato fuerte|4|15|45|400 g espagueti;400 g carne molida de res;5 piece jitomate;1 piece zanahoria;0.5 piece cebolla;2 clove ajo;3 tbsp aceite de oliva;sal;pimienta|Sofríe las verduras y la carne./Agrega el jitomate y cocina 30 minutos./Sirve sobre el espagueti.
Espagueti a la carbonara|Italiana|Plato fuerte|2|10|15|200 g espagueti;100 g tocino;3 huevo;60 g queso parmesano;pimienta|Cuece la pasta./Dora el tocino./Mezcla fuera del fuego con huevo y queso.
Lasaña de carne|Italiana|Plato fuerte|8|30|60|500 g pasta para lasaña;600 g carne molida de res;6 piece jitomate;400 g queso mozzarella;2 cup leche;3 tbsp mantequilla;3 tbsp harina;sal|Prepara la salsa de carne./Haz una bechamel con mantequilla, harina y leche./Arma en capas y hornea.
Risotto de hongos|Italiana|Plato fuerte|4|10|35|300 g arroz arborio;300 g champiñón;1 l caldo de verduras;0.5 cup vino blanco;60 g queso parmesano;2 tbsp mantequilla;0.5 piece cebolla|Sofríe la cebolla y el arroz./Vierte el vino y el caldo poco a poco./Agrega los hongos, el queso y la mantequilla.
Pizza margarita|Italiana|Plato fuerte|4|90|15|500 g harina;7 g levadura;300 ml agua;4 piece jitomate;250 g queso mozzarella;2 tbsp aceite de oliva;albahaca;sal|Amasa y deja reposar una hora./Extiende y cubre con jitomate y queso./Hornea muy caliente.
Ñoquis con salsa de queso|Italiana|Plato fuerte|4|40|15|1 kg papa;300 g harina;1 huevo;200 g queso azul;1 cup crema;sal|Haz una masa con papa, harina y huevo./Corta y hierve hasta que floten./Sirve con la salsa.
Paella mixta|Española|Plato fuerte|8|30|45|3 cup arroz;500 g pollo (en piezas);400 g camarón;300 g mejillón;1 piece pimiento rojo;1 cup chícharo;1.5 l caldo de pescado;1 pinch azafrán;sal|Dora el pollo y las verduras./Agrega arroz, azafrán y caldo./Acomoda los mariscos y termina sin mover.
Tortilla española|Española|Plato fuerte|4|15|25|600 g papa;6 huevo;1 piece cebolla;1 cup aceite de oliva;sal|Confita las papas con la cebolla./Mezcla con el huevo batido./Cuaja por ambos lados.
Gazpacho andaluz|Española|Sopa|4|15||1 kg jitomate;1 piece pepino;1 piece pimiento rojo;1 clove ajo;2 slice pan de caja;0.25 cup aceite de oliva;2 tbsp vinagre;sal|Licúa todo hasta que quede terso./Refrigera al menos dos horas.
Croquetas de jamón|Española|Botana|6|40|20|150 g jamón serrano;80 g mantequilla;100 g harina;750 ml leche;2 huevo;1.5 cup pan molido;1 cup aceite|Haz una bechamel espesa con el jamón./Enfría, forma y empaniza./Fríe hasta dorar.
Ratatouille|Francesa|Guarnición|4|20|40|1 piece berenjena;2 piece calabacita;1 piece pimiento rojo;4 piece jitomate;1 piece cebolla;2 clove ajo;3 tbsp aceite de oliva;tomillo;sal|Sofríe cada verdura por separado./Junta todo con el tomillo y cocina a fuego bajo.
Quiche de espinacas|Francesa|Plato fuerte|6|25|40|200 g harina;100 g mantequilla;300 g espinaca;4 huevo;1 cup crema;150 g queso gruyere;sal|Prepara la masa y hornéala diez minutos./Rellena con espinacas, huevo, crema y queso./Hornea hasta que cuaje.
Crepas de cajeta|Mexicana|Postre|4|10|20|1 cup harina;2 huevo;1.5 cup leche;2 tbsp mantequilla;1 cup cajeta;50 g nuez|Licúa la mezcla y reposa./Haz las crepas en un sartén./Baña con cajeta y nuez.
Pollo teriyaki|Japonesa|Plato fuerte|4|10|20|700 g muslo de pollo;0.5 cup salsa de soya;3 tbsp miel;1 tsp jengibre;1 clove ajo;1 tbsp ajonjolí|Dora el pollo./Agrega la salsa con miel, jengibre y ajo./Reduce y sirve con ajonjolí.
Ramen casero|Japonesa|Sopa|4|20|90|400 g fideo para ramen;500 g carne de cerdo;2 l caldo de pollo;4 huevo;0.25 cup salsa de soya;2 clove ajo;1 tsp jengibre;4 piece cebollín|Cuece el cerdo en el caldo./Sazona con soya, ajo y jengibre./Sirve con fideos, huevo y cebollín.
Arroz frito con verduras|China|Arroz|4|10|12|3 cup arroz (cocido);2 huevo;1 piece zanahoria;0.5 cup chícharo;3 tbsp salsa de soya;2 piece cebollín;2 tbsp aceite|Saltea las verduras a fuego alto./Agrega huevo y arroz./Sazona con soya.
Pollo agridulce|China|Plato fuerte|4|20|20|600 g pechuga de pollo;1 piece pimiento rojo;1 cup piña;0.25 cup vinagre;0.25 cup azúcar;3 tbsp catsup;2 tbsp fécula de maíz|Reboza y fríe el pollo./Prepara la salsa con vinagre, azúcar y catsup./Mezcla con piña y pimiento.
Pad thai|Tailandesa|Plato fuerte|2|20|10|200 g fideo de arroz;200 g camarón;2 huevo;1 cup germen de soya;50 g cacahuate;2 tbsp salsa de pescado;1 piece limón|Remoja los fideos./Saltea camarones y huevo./Agrega fideos, salsa y germen./Termina con cacahuate y limón.
Curry rojo de verduras|Tailandesa|Plato fuerte|4|15|20|2 can leche de coco;2 tbsp pasta de curry rojo;1 piece berenjena;1 piece pimiento rojo;200 g ejote;albahaca|Fríe la pasta de curry./Agrega la leche de coco y las verduras./Cocina hasta que estén suaves.
Pollo tikka masala|India|Plato fuerte|4|30|35|800 g pechuga de pollo;1 cup yogur natural;4 piece jitomate;1 cup crema;2 tbsp garam masala;1 tsp jengibre;3 clove ajo;sal|Marina el pollo en yogur y especias./Ásalo./Termínalo en la salsa de jitomate y crema.
Dal de lentejas|India|Sopa|4|10|35|300 g lenteja;1 piece cebolla;2 piece jitomate;1 tsp cúrcuma;1 tsp comino;2 clove ajo;1 tsp jengibre;sal|Cuece las lentejas con cúrcuma./Sofríe cebolla, ajo y especias./Mezcla y hierve cinco minutos.
Hummus|Árabe|Botana|6|10||2 can garbanzo;3 tbsp tahini;1 piece limón;1 clove ajo;0.25 cup aceite de oliva;sal|Licúa todo hasta que quede cremoso./Sirve con aceite de oliva.
Falafel|Árabe|Plato fuerte|4|30|15|400 g garbanzo (remojado);0.5 piece cebolla;3 clove ajo;1 tsp comino;2 tbsp harina;1 cup aceite;perejil;sal|Muele el garbanzo con lo demás./Forma bolitas./Fríelas hasta que doren.
Tabule|Árabe|Ensalada|4|25||150 g trigo bulgur;3 piece jitomate;1 piece pepino;3 piece limón;0.25 cup aceite de oliva;perejil;hierbabuena;sal|Hidrata el trigo./Pica las verduras y las hierbas./Mezcla y aliña.
Lomo saltado|Peruana|Plato fuerte|4|15|15|600 g lomo de res;1 piece cebolla morada;3 piece jitomate;500 g papa (frita);0.25 cup salsa de soya;2 tbsp vinagre;cilantro|Saltea la carne a fuego muy alto./Agrega cebolla y jitomate./Añade soya, vinagre y papas.
Empanadas de carne|Argentina|Botana|6|45|25|500 g harina;150 g manteca;500 g carne molida de res;1 piece cebolla;2 huevo (cocido);0.5 cup aceituna;1 tsp comino;sal|Haz la masa y reposa./Guisa la carne con cebolla y comino./Rellena, cierra y hornea.
Arepas con queso|Venezolana|Desayuno|4|10|20|2 cup harina de maíz precocida;2.5 cup agua;200 g queso fresco;1 tsp sal|Amasa y forma las arepas./Dóralas por ambos lados./Rellena con queso.
Hamburguesas caseras|Estadounidense|Plato fuerte|4|15|12|600 g carne molida de res;4 piece pan para hamburguesa;4 slice queso amarillo;1 piece jitomate;0.5 piece lechuga;sal;pimienta|Forma las hamburguesas y sazona./Ásalas y agrega el queso./Arma con las verduras.
Macarrones con queso|Estadounidense|Plato fuerte|4|10|25|400 g macarrones;300 g queso cheddar;2 cup leche;3 tbsp mantequilla;3 tbsp harina;sal;pimienta|Cuece la pasta./Haz una bechamel y funde el queso./Mezcla y gratina.
Hot cakes esponjosos|Estadounidense|Desayuno|4|10|15|2 cup harina;2 tsp polvo para hornear;2 huevo;1.5 cup leche;2 tbsp mantequilla;2 tbsp azúcar;1 pinch sal|Mezcla los secos y luego los líquidos./Cocina porciones en un sartén./Sirve con miel.
Puré de papa|Internacional|Guarnición|4|10|25|1 kg papa;0.5 cup leche;50 g mantequilla;sal;pimienta|Cuece las papas y machácalas./Mezcla con leche caliente y mantequilla.
Verduras al horno|Internacional|Guarnición|4|15|30|2 piece calabacita;2 piece zanahoria;1 piece brócoli;1 piece pimiento rojo;3 tbsp aceite de oliva;romero;sal|Corta las verduras y alíñalas./Hornea a 200 grados hasta dorar.
Papas al romero|Internacional|Acompañamiento|4|10|40|1 kg papa;3 tbsp aceite de oliva;4 clove ajo;romero;sal|Corta las papas en gajos./Mezcla con aceite, ajo y romero./Hornea hasta que estén crujientes.
Pollo rostizado al limón|Internacional|Plato fuerte|6|15|80|1 piece pollo entero;2 piece limón;50 g mantequilla;5 clove ajo;tomillo;sal;pimienta|Unta el pollo con mantequilla y hierbas./Rellena con limón y ajo./Hornea hasta que la piel dore.
Salmón a la plancha|Internacional|Plato fuerte|2|5|10|2 piece filete de salmón;1 tbsp aceite de oliva;1 piece limón;eneldo;sal;pimienta|Seca y sazona el salmón./Cocina primero del lado de la piel./Sirve con limón.
Flan napolitano|Mexicana|Postre|8|15|60|5 huevo;1 can leche condensada;1 can leche evaporada;190 g queso crema;1 cup azúcar;1 tsp vainilla|Haz un caramelo con el azúcar./Licúa lo demás y vierte en el molde./Hornea a baño María y enfría.
Pastel de tres leches|Mexicana|Pastel|12|30|35|2 cup harina;6 huevo;1 cup azúcar;1 can leche condensada;1 can leche evaporada;1 cup crema;1 tsp vainilla;2 tsp polvo para hornear|Bate huevos con azúcar e integra la harina./Hornea y pica el pan./Baña con las leches y refrigera.
Pastel de chocolate|Internacional|Pastel|10|20|40|2 cup harina;0.75 cup cocoa;1.5 cup azúcar;3 huevo;1 cup leche;0.5 cup aceite;2 tsp polvo para hornear|Mezcla los secos./Integra los líquidos./Hornea a 180 grados.
Churros con chocolate|Española|Postre|6|15|20|1 cup agua;1 cup harina;1 cup aceite;0.5 cup azúcar;1 stick canela;200 g chocolate;1 cup leche;1 pinch sal|Hierve el agua y agrega la harina de golpe./Fríe tiras de masa./Pasa por azúcar y sirve con chocolate.
Tiramisu|Italiana|Postre|8|30||500 g queso mascarpone;4 huevo;0.5 cup azúcar;300 g soletas;1.5 cup café;2 tbsp cocoa|Bate yemas, azúcar y mascarpone./Integra las claras a punto de nieve./Alterna con soletas mojadas en café y refrigera.
Galletas de avena|Internacional|Postre|24|15|12|2 cup avena;1 cup harina;150 g mantequilla;0.75 cup azúcar mascabado;1 huevo;0.5 cup pasa;1 tsp canela|Acrema la mantequilla con el azúcar./Integra lo demás./Hornea hasta que doren las orillas.
Gelatina de mosaico|Mexicana|Postre|12|40||3 piece gelatina de sabor;1 can leche condensada;1 can leche evaporada;30 g grenetina;1.5 l agua|Prepara las gelatinas y córtalas en cubos./Mezcla las leches con la grenetina./Vierte sobre los cubos y cuaja.
Agua de jamaica|Mexicana|Bebida|8|5|10|1 cup flor de jamaica;2 l agua;0.5 cup azúcar|Hierve la jamaica diez minutos./Cuela, endulza y enfría.
Agua de horchata|Mexicana|Bebida|8|15||1 cup arroz (remojado);1 stick canela;1 can leche evaporada;1.5 l agua;0.5 cup azúcar|Licúa el arroz con la canela./Cuela y mezcla con leche, agua y azúcar.
Licuado de plátano|Internacional|Licuado|1|5||1 piece plátano;1 cup leche;1 tsp miel;1 pinch canela|Licúa todo y sirve frío.
Café de olla|Mexicana|Café|4|2|10|1 l agua;4 tbsp café molido;1 stick canela;80 g piloncillo|Hierve el agua con canela y piloncillo./Agrega el café, apaga y reposa./Cuela y sirve.
Agua con limón|||1|||1 piece limón;1 cup agua|Mezcla y sirve.
Receta de la abuela sin datos|||4|||carne;verduras;sal|Guisa todo hasta que huela bien.
Lasaña vegetariana de berenjena, calabacita y espinacas con salsa de jitomate rostizado, bechamel de nuez moscada y queso gratinado|Mediterránea contemporánea|Plato fuerte para compartir|50|75|110|3 kg berenjena;2.5 kg calabacita;1.75 kg espinaca;4 kg jitomate;2 kg pasta para lasaña;1.5 kg queso mozzarella;500 g queso parmesano;3 l leche;250 g mantequilla;250 g harina;4 piece cebolla;12 clove ajo;1 cup aceite de oliva;2 can puré de tomate;3 piece zanahoria;2 piece pimiento rojo;1 kg champiñón;1 pinch nuez moscada;1.5 tsp azúcar;albahaca (fresca, picada justo antes de servir para que no se ponga negra);orégano;sal;pimienta|Precalienta el horno a 200 grados./Corta la berenjena y la calabacita en láminas./Sala las láminas y déjalas escurrir 30 minutos./Rostiza los jitomates con el ajo y la cebolla./Licúa el jitomate rostizado con el puré./Sofríe zanahoria, pimiento y champiñones y mézclalos con la salsa./Cocina la salsa a fuego bajo durante 40 minutos, moviendo de vez en cuando para que no se pegue en el fondo de la olla, y corrige la acidez con el azúcar si hace falta./Derrite la mantequilla e integra la harina./Vierte la leche poco a poco sin dejar de batir./Agrega la nuez moscada./Asa las láminas de verdura./Arma en capas: salsa, pasta, verduras, bechamel y queso./Hornea 45 minutos cubierto con aluminio./Destapa y gratina 10 minutos./Reposa 15 minutos antes de cortar.
Calabacitas con elote|Mexicana|Guarnición|4|10|20|4 piece calabacita;1 cup grano de elote;2 piece jitomate;0.25 piece cebolla;100 g queso fresco;1 tbsp aceite;sal|Sofríe cebolla y jitomate./Agrega calabacita y elote y tapa./Sirve con queso.
`;

const INGREDIENT =
  /^(?:(?<amount>\d+(?:\.\d+)?) (?:(?<unit>[a-z]+) )?)?(?<name>[^(]+?)(?: \((?<note>.+)\))?$/;

function parseIngredient(text: string): IngredientLine {
  const groups = INGREDIENT.exec(text)?.groups;
  if (groups === undefined) {
    throw new Error(`Mock ingredient can't be read: ${text}`);
  }
  const { amount, unit, name = '', note } = groups;
  if (amount === undefined) {
    return {
      quantity: null,
      unit: null,
      ingredientName: name,
      note: note ?? 'al gusto',
      scalable: false,
    };
  }
  // "2 huevo (cocido)" or "4 filete de pescado": the word after the amount isn't a unit.
  const known = unit !== undefined && isUnitCode(unit) ? unit : null;
  return {
    quantity: parseQuantity(amount),
    unit: known,
    ingredientName: unit !== undefined && known === null ? `${unit} ${name}` : name,
    note: note ?? '',
    scalable: true,
  };
}

function parseMinutes(text: string): number | null {
  return text === '' ? null : Number(text);
}

/**
 * Most recipes get a web photo (they need a connection), every fifth has none,
 * and one link is broken on purpose to show the fallback.
 */
function photoUri(index: number): string {
  if (index % 5 === 4) {
    return '';
  }
  return index === 10
    ? 'https://mock-photo.invalid/broken.jpg'
    : `https://picsum.photos/seed/mock-recipe-${index + 1}/600/450`;
}

function parseRow(row: string, index: number): RecipeInput {
  const [
    title = '',
    cuisine,
    course,
    servings,
    prep = '',
    cook = '',
    ingredients = '',
    steps = '',
  ] = row.split('|');
  return {
    title,
    cuisine,
    course,
    baseServings: Number(servings),
    prepMinutes: parseMinutes(prep),
    cookMinutes: parseMinutes(cook),
    photoUri: photoUri(index),
    // Some recipes have a description and notes, as in real use.
    description: index % 3 === 0 ? `Receta de prueba: ${title.toLowerCase()}.` : '',
    notes: index % 7 === 0 ? 'Nota de prueba: queda mejor si se prepara un día antes.' : '',
    ingredients: ingredients.split(';').map(parseIngredient),
    steps: steps.split('/'),
  };
}

const baseRecipes: readonly RecipeInput[] = ROWS.trim().split('\n').map(parseRow);

/** Added to the title of each repeat of the 100 base recipes, so titles stay different. */
const VARIANTS = [
  '',
  'de la abuela',
  'estilo casero',
  'para fiesta',
  'extra picante',
  'versión rápida',
  'de domingo',
  'para llevar',
  'sin gluten',
  'de temporada',
] as const;

/** How many recipes each mock set has, smallest first. */
export const MOCK_SIZES = [100, 500, 1000] as const;

/** The first 100 are the base recipes; the rest are variants with their own title and photo. */
export const mockRecipes: readonly RecipeInput[] = VARIANTS.flatMap((variant, repeat) =>
  baseRecipes.map((recipe, index) =>
    variant === ''
      ? recipe
      : {
          ...recipe,
          title: `${recipe.title} ${variant}`,
          photoUri: photoUri(repeat * baseRecipes.length + index),
        },
  ),
);
