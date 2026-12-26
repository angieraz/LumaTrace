"""Re-export realesr-general-x4v3 (SRVGGNetCompact) from the official
Real-ESRGAN weights to ONNX: NCHW in/out, dynamic H/W, opset 17, fp32.

Architecture copied from Real-ESRGAN (BSD-3-Clause, Xintao Wang):
https://github.com/xinntao/Real-ESRGAN/blob/master/realesrgan/archs/srvgg_arch.py
"""
import sys
import torch
from torch import nn
from torch.nn import functional as F


class SRVGGNetCompact(nn.Module):
    def __init__(self, num_in_ch=3, num_out_ch=3, num_feat=64, num_conv=16, upscale=4, act_type='prelu'):
        super().__init__()
        self.upscale = upscale
        self.body = nn.ModuleList()
        self.body.append(nn.Conv2d(num_in_ch, num_feat, 3, 1, 1))
        self.body.append(self._act(act_type, num_feat))
        for _ in range(num_conv):
            self.body.append(nn.Conv2d(num_feat, num_feat, 3, 1, 1))
            self.body.append(self._act(act_type, num_feat))
        self.body.append(nn.Conv2d(num_feat, num_out_ch * upscale * upscale, 3, 1, 1))
        self.upsampler = nn.PixelShuffle(upscale)

    @staticmethod
    def _act(act_type, num_feat):
        if act_type == 'relu':
            return nn.ReLU(inplace=True)
        if act_type == 'prelu':
            return nn.PReLU(num_parameters=num_feat)
        if act_type == 'leakyrelu':
            return nn.LeakyReLU(negative_slope=0.1, inplace=True)
        raise ValueError(act_type)

    def forward(self, x):
        out = x
        for layer in self.body:
            out = layer(out)
        out = self.upsampler(out)
        base = F.interpolate(x, scale_factor=self.upscale, mode='nearest')
        return out + base


def main(pth_path: str, out_path: str) -> None:
    state = torch.load(pth_path, map_location='cpu', weights_only=True)
    params = state.get('params', state)
    model = SRVGGNetCompact(num_in_ch=3, num_out_ch=3, num_feat=64, num_conv=32, upscale=4, act_type='prelu')
    model.load_state_dict(params, strict=True)
    model.eval()

    dummy = torch.rand(1, 3, 64, 64)
    torch.onnx.export(
        model,
        dummy,
        out_path,
        input_names=['input'],
        output_names=['output'],
        dynamic_axes={
            'input': {2: 'height', 3: 'width'},
            'output': {2: 'height_x4', 3: 'width_x4'},
        },
        opset_version=17,
        do_constant_folding=True,
        dynamo=False,
    )
    print(f'exported {out_path}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
