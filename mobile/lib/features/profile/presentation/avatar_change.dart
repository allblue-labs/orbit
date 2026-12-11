/// Escolher, enquadrar e salvar a foto de perfil.
///
/// Um caminho só para "Meus dados" e para os primeiros passos: o tipo sai dos
/// bytes que de fato sobem (o enquadramento produz PNG), e nenhum objeto de
/// erro vira texto na tela.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../../core/errors/orbit_exception.dart';
import '../../../core/media/media_type.dart';
import '../application/profile_providers.dart';
import 'avatar_crop_sheet.dart';

final avatarImagePickerProvider = Provider<ImagePicker>((ref) => ImagePicker());

/// `true` quando a foto nova ficou salva. Desistir no caminho devolve `false`
/// sem aviso; falhas avisam por snackbar.
Future<bool> pickCropAndSaveAvatar(
  BuildContext context,
  WidgetRef ref,
  ImageSource origem,
) async {
  void avisar(String mensagem) => ScaffoldMessenger.maybeOf(
    context,
  )?.showSnackBar(SnackBar(content: Text(mensagem)));

  try {
    final arquivo = await ref
        .read(avatarImagePickerProvider)
        .pickImage(
          source: origem,

          /// Reduzido na captura: uma foto de 12 MP vira avatar de 88 pixels,
          /// e subir o original gasta o pacote de dados de quem está em campo.
          maxWidth: 1024,
          maxHeight: 1024,
          imageQuality: 85,
        );
    if (arquivo == null || !context.mounted) return false;

    final original = await arquivo.readAsBytes();
    if (!context.mounted) return false;

    final recortada = await showAvatarCropSheet(context, bytes: original);
    /* Desistiu do enquadramento: nada sobe. */
    if (recortada == null || !context.mounted) return false;

    final tipo = detectMimeType(recortada);
    if (tipo == null) {
      avisar('Não foi possível preparar a imagem.');
      return false;
    }

    final ok = await ref
        .read(profileEditControllerProvider.notifier)
        .changePhoto(bytes: recortada, fileName: 'avatar.png', mimeType: tipo);
    if (!context.mounted) return ok;
    if (!ok) {
      final erro = ref.read(profileEditControllerProvider).error;
      avisar(
        OrbitException.publicCopyForAny(
          erro,
          prefixo: 'Não foi possível atualizar sua foto.',
        ),
      );
    }
    return ok;
  } on PlatformException catch (error) {
    if (!context.mounted) return false;
    final denied =
        error.code.contains('denied') || error.code.contains('restricted');
    avisar(
      denied
          ? 'Não foi possível acessar ${origem == ImageSource.camera ? 'a câmera' : 'suas fotos'}. Confira as permissões nas configurações do aparelho.'
          : 'Não foi possível selecionar a foto. Tente novamente.',
    );
    return false;
  } on Object {
    if (context.mounted) {
      avisar('Não foi possível abrir a foto. Tente novamente.');
    }
    return false;
  }
}
