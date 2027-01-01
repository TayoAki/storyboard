/**
 * The words and phrases starter rules look for, in English, German, Spanish
 * and French. They are matched anywhere in the subject (for newsletters, in
 * the text), so each is long enough not to turn up inside an everyday
 * sentence. A phrase may not contain a comma or "|": those separate phrases.
 */
type Words = { en: string[]; de: string[]; es: string[]; fr: string[] };

const WORDS = {
  receipts: {
    en: ["receipt", "invoice", "order confirmation", "payment received", "payment confirmation", "thanks for your order", "thank you for your order"],
    de: ["rechnung", "quittung", "zahlungsbeleg", "bestellbestätigung", "auftragsbestätigung", "zahlungsbestätigung", "zahlung erhalten", "zahlungseingang", "ihre bestellung", "deine bestellung"],
    es: ["recibo", "factura", "confirmación de pedido", "confirmación de tu pedido", "confirmación de su pedido", "pago recibido", "confirmación de pago", "hemos recibido tu pago", "hemos recibido su pago", "gracias por tu pedido", "gracias por su pedido", "gracias por tu compra", "gracias por su compra"],
    fr: ["reçu de paiement", "votre reçu", "ton reçu", "facture", "confirmation de commande", "confirmation de votre commande", "paiement reçu", "confirmation de paiement", "merci pour votre commande", "merci pour votre achat", "merci de votre commande"],
  },
  statements: {
    en: ["statement is ready", "statement is available", "your statement", "bill is ready", "your bill", "payment due", "payment is due", "amount due"],
    de: ["kontoauszug", "kreditkartenabrechnung", "abrechnung ist verfügbar", "abrechnung liegt bereit", "abrechnung steht bereit", "zahlung fällig", "zahlung ist fällig", "fällige rechnung", "rechnung ist fällig"],
    es: ["extracto bancario", "extracto está disponible", "extracto ya está disponible", "tu extracto", "su extracto", "estado de cuenta", "factura está lista", "factura ya está disponible", "pago pendiente", "vencimiento de pago", "importe pendiente"],
    fr: ["relevé de compte", "votre relevé", "relevé est disponible", "facture est disponible", "facture à payer", "facture à régler", "échéance de paiement", "montant dû", "paiement à effectuer"],
  },
  renewals: {
    en: ["will renew", "renews on", "renewal reminder", "renewal notice", "trial ends", "trial is ending", "trial will end", "payment failed", "payment was declined", "card was declined", "update your payment"],
    de: ["verlängert sich", "wird verlängert", "verlängerung ihres", "verlängerung deines", "testphase endet", "testzeitraum endet", "probezeitraum endet", "zahlung fehlgeschlagen", "zahlung ist fehlgeschlagen", "zahlung abgelehnt", "karte wurde abgelehnt", "zahlungsmethode aktualisieren", "zahlungsdaten aktualisieren"],
    es: ["se renovará", "se renueva el", "renovación de tu", "renovación de su", "aviso de renovación", "prueba termina", "prueba finaliza", "periodo de prueba", "período de prueba", "pago fallido", "pago rechazado", "pago ha sido rechazado", "tarjeta rechazada", "tarjeta ha sido rechazada", "actualiza tu método de pago", "actualice su método de pago"],
    fr: ["sera renouvelé", "se renouvelle le", "renouvellement de votre", "avis de renouvellement", "période d'essai", "période d’essai", "essai se termine", "essai gratuit se termine", "échec du paiement", "échec de paiement", "paiement refusé", "paiement a échoué", "carte refusée", "carte a été refusée", "mettez à jour votre moyen de paiement"],
  },
  newsletters: {
    en: ["unsubscribe", "view in browser", "view this email in your browser", "manage your preferences", "email preferences", "update your preferences"],
    de: ["newsletter abbestellen", "newsletter abmelden", "vom newsletter abmelden", "abbestellen", "im browser ansehen", "im browser öffnen", "online ansehen", "e-mail-einstellungen", "einstellungen verwalten"],
    es: ["darse de baja", "darte de baja", "date de baja", "cancelar la suscripción", "cancelar suscripción", "cancelar tu suscripción", "ver en el navegador", "ver este correo en", "gestionar tus preferencias", "preferencias de correo"],
    fr: ["se désabonner", "se désinscrire", "vous désabonner", "vous désinscrire", "désabonnement", "désinscription", "voir dans le navigateur", "version en ligne", "afficher dans votre navigateur", "gérer vos préférences", "préférences d'e-mail"],
  },
  marketing: {
    en: ["% off", "flash sale", "sale ends", "sale is on", "big sale", "special offer", "limited time", "last chance", "promo code", "discount code", "exclusive offer", "free shipping", "deal of the", "black friday", "cyber monday"],
    de: ["% rabatt", "% auf alles", "sonderangebot", "nur für kurze zeit", "letzte chance", "rabattcode", "gutscheincode", "schlussverkauf", "exklusives angebot", "versandkostenfrei", "kostenloser versand"],
    es: ["% de descuento", "% dto", "oferta especial", "oferta exclusiva", "ofertas exclusivas", "por tiempo limitado", "última oportunidad", "últimas horas", "código de descuento", "código promocional", "envío gratis", "rebajas"],
    fr: ["% de réduction", "% sur tout", "offre spéciale", "offre exclusive", "durée limitée", "dernière chance", "derniers jours", "code promo", "livraison gratuite", "livraison offerte", "ventes privées", "soldes"],
  },
  calendar: {
    en: ["invitation:", "updated invitation", "accepted:", "declined:", "tentatively accepted:", "canceled event", "cancelled event", "canceled:", "cancelled:", "new event:"],
    de: ["einladung:", "aktualisierte einladung", "zugesagt:", "abgelehnt:", "abgesagt:", "abgesagter termin", "mit vorbehalt:", "terminabsage", "besprechungsanfrage"],
    es: ["invitación:", "invitación actualizada", "aceptado:", "aceptada:", "rechazado:", "rechazada:", "cancelado:", "cancelada:", "evento cancelado", "provisional:"],
    fr: ["invitation :", "invitation mise à jour", "invitation modifiée", "accepté :", "accepté:", "acceptée :", "refusé :", "refusé:", "annulé :", "annulé:", "événement annulé", "provisoire :"],
  },
  travel: {
    en: ["booking confirmation", "booking confirmed", "itinerary", "e-ticket", "eticket", "boarding pass", "check-in is open", "check in online", "reservation confirmed", "reservation confirmation", "flight confirmation"],
    de: ["buchungsbestätigung", "buchung bestätigt", "buchung ist bestätigt", "reservierungsbestätigung", "reservierung bestätigt", "bordkarte", "reiseplan", "reiseunterlagen", "online-check-in", "check-in ist geöffnet", "ihr ticket", "flugbestätigung"],
    es: ["confirmación de reserva", "confirmación de tu reserva", "confirmación de su reserva", "reserva confirmada", "tarjeta de embarque", "itinerario", "billete electrónico", "facturación abierta", "facturación en línea", "confirmación de vuelo"],
    fr: ["confirmation de réservation", "confirmation de votre réservation", "réservation confirmée", "réservation est confirmée", "carte d'embarquement", "carte d’embarquement", "billet électronique", "itinéraire", "enregistrement en ligne", "enregistrement est ouvert", "confirmation de vol"],
  },
  security: {
    en: ["security alert", "new sign-in", "new sign in", "new login", "new device", "password was changed", "password changed", "password reset", "reset your password", "unusual activity", "suspicious activity", "unusual sign-in"],
    de: ["sicherheitswarnung", "sicherheitshinweis", "neue anmeldung", "neues gerät", "passwort geändert", "passwort wurde geändert", "passwort zurücksetzen", "ungewöhnliche aktivität", "ungewöhnliche anmeldung", "verdächtige aktivität"],
    es: ["alerta de seguridad", "aviso de seguridad", "nuevo inicio de sesión", "nuevo dispositivo", "contraseña cambiada", "contraseña ha sido cambiada", "contraseña ha cambiado", "cambio de contraseña", "restablecer contraseña", "restablece tu contraseña", "restablecer tu contraseña", "restablezca su contraseña", "actividad inusual", "actividad sospechosa"],
    fr: ["alerte de sécurité", "nouvelle connexion", "nouvel appareil", "mot de passe modifié", "mot de passe a été modifié", "mot de passe a été changé", "réinitialisation de votre mot de passe", "réinitialiser votre mot de passe", "réinitialisez votre mot de passe", "activité inhabituelle", "activité suspecte", "connexion inhabituelle"],
  },
  codes: {
    en: ["verification code", "security code", "login code", "sign-in code", "one-time code", "one-time password", "one time passcode", "your code is", "confirm your email", "verify your email", "confirmation code"],
    de: ["bestätigungscode", "verifizierungscode", "sicherheitscode", "anmeldecode", "einmalcode", "einmalpasswort", "ihr code", "dein code", "e-mail-adresse bestätigen", "e-mail bestätigen", "bestätigen sie ihre e-mail", "bestätige deine e-mail"],
    es: ["código de verificación", "código de seguridad", "código de acceso", "código de inicio de sesión", "código de confirmación", "código de un solo uso", "tu código", "su código", "confirma tu correo", "confirme su correo", "verifica tu correo", "verifique su correo"],
    fr: ["code de vérification", "code de sécurité", "code de connexion", "code de confirmation", "code à usage unique", "votre code", "confirmez votre adresse", "vérifiez votre adresse", "confirmez votre e-mail", "vérifiez votre e-mail"],
  },
  shipping: {
    en: ["has shipped", "have shipped", "is on its way", "on the way", "out for delivery", "was delivered", "has been delivered", "delivery update", "tracking number", "your package", "your parcel"],
    de: ["wurde versandt", "wurde verschickt", "wurde versendet", "ist unterwegs", "in zustellung", "wird heute zugestellt", "wurde zugestellt", "versandbestätigung", "sendungsnummer", "sendungsverfolgung", "ihr paket", "dein paket", "ihre sendung", "deine sendung"],
    es: ["ha sido enviado", "se ha enviado", "hemos enviado tu pedido", "hemos enviado su pedido", "está en camino", "en reparto", "ha sido entregado", "pedido entregado", "número de seguimiento", "seguimiento de tu envío", "tu paquete", "su paquete", "tu envío", "su envío"],
    fr: ["a été expédié", "a été expédiée", "est en route", "en cours de livraison", "a été livré", "a été livrée", "suivi de livraison", "numéro de suivi", "suivi de votre", "votre colis", "confirmation d'expédition", "confirmation d’expédition"],
  },
  "out-of-office": {
    en: ["out of office", "out of the office", "automatic reply", "auto-reply", "autoreply", "auto reply"],
    de: ["abwesenheitsnotiz", "abwesenheitsnachricht", "automatische antwort", "automatische abwesenheit", "nicht im büro"],
    es: ["fuera de la oficina", "fuera de oficina", "respuesta automática", "respuesta de ausencia"],
    fr: ["absence du bureau", "absent du bureau", "réponse automatique", "message d'absence", "message d’absence"],
  },
  "job-applications": {
    en: ["your application", "application received", "thank you for applying", "thanks for applying", "application update", "interview invitation", "interview with", "schedule an interview", "next steps in your application"],
    de: ["ihre bewerbung", "deine bewerbung", "bewerbungseingang", "eingang ihrer bewerbung", "vorstellungsgespräch", "bewerbungsgespräch"],
    es: ["tu candidatura", "su candidatura", "tu solicitud de empleo", "su solicitud de empleo", "entrevista de trabajo", "invitación a una entrevista", "gracias por postular", "proceso de selección"],
    fr: ["votre candidature", "ta candidature", "entretien d'embauche", "entretien d’embauche", "invitation à un entretien", "accusé de réception de candidature", "processus de recrutement"],
  },
} satisfies Record<string, Words>;

export type WordList = keyof typeof WORDS;
/** A starter rule's phrases in every language, as a condition holds them. */
export const templateWords = (list: WordList): string => [...new Set(Object.values(WORDS[list]).flat())].join(", ");
export const templateWordLists = Object.keys(WORDS) as WordList[];
